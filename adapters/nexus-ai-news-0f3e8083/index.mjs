const ADAPTER_ID = "nexus-ai-news-0f3e8083";
const REF_PREFIX = `${ADAPTER_ID}@`;
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;
const MAX_QUERY_CHARS = 200;
const MAX_TOKEN_CHARS = 4096;

const EVENT_TYPES = new Set([
  "launch",
  "funding",
  "release",
  "acquisition",
  "paper",
  "update",
  "shutdown",
  "other",
]);

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  throw error;
}

function invalidRef(message = "引用格式无效") {
  fail("OBJECT_INVALID_REF", message);
}

function upstreamFail(message = "上游读取失败") {
  fail("UPSTREAM_ERROR", message);
}

function notFound(message = "未找到指定对象") {
  fail("OBJECT_NOT_FOUND", message);
}

function isPresent(value) {
  return value !== undefined && value !== null && value !== "";
}

function isObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function singleLine(value) {
  return String(value ?? "")
    .replace(/\s+/g, " ")
    .trim();
}

function toolText(result) {
  if (!Array.isArray(result?.content)) return "";
  const part = result.content.find(
    (entry) => entry && entry.type === "text" && typeof entry.text === "string",
  );
  return part ? part.text.trim() : "";
}

function parseToolPayload(result) {
  if (isObject(result.structuredContent)) return result.structuredContent;

  const text = toolText(result);
  if (!text) upstreamFail("上游返回空响应");

  try {
    const parsed = JSON.parse(text);
    if (isObject(parsed)) return parsed;
  } catch {
    upstreamFail("上游返回无法解析");
  }

  upstreamFail("上游返回无法解析");
}

async function callTool(ctx, tool, args, signal) {
  let result;
  try {
    result = signal ? await ctx.mcp.call(tool, args, { signal }) : await ctx.mcp.call(tool, args);
  } catch (error) {
    if (signal?.aborted) throw error;
    upstreamFail(`${tool} 调用失败`);
  }

  if (!result) upstreamFail(`${tool} 无响应`);
  if (result.isError) upstreamFail(toolText(result).slice(0, 300) || `${tool} 返回错误`);
  return parseToolPayload(result);
}

function readItems(payload) {
  if (!payload || !Array.isArray(payload.items)) upstreamFail("上游新闻列表格式无效");
  return payload.items;
}

function normalizeUrl(raw) {
  if (typeof raw !== "string") return "";
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "";
    return parsed.href;
  } catch {
    return "";
  }
}

function makeNewsRef(mode, params = {}) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (isPresent(value)) query.set(key, String(value));
  }
  const tail = query.toString();
  return `${REF_PREFIX}news=${mode}${tail ? `&${tail}` : ""}`;
}

function makeItemRef(item) {
  const key = Buffer.from(JSON.stringify({ u: item.url, t: item.title }), "utf8").toString(
    "base64url",
  );
  return makeNewsRef("item", { k: key });
}

function eventRef(eventType) {
  return `${REF_PREFIX}event=${encodeURIComponent(eventType)}`;
}

function normalizeItem(raw) {
  if (!raw || typeof raw !== "object") upstreamFail("上游新闻条目格式无效");
  const title = typeof raw.title === "string" ? raw.title.trim() : "";
  const url = typeof raw.url === "string" ? raw.url.trim() : "";
  if (!title || !url) upstreamFail("上游新闻条目缺少标题或 URL");
  return { ...raw, title, url, ref: makeItemRef({ title, url }) };
}

function readTextParam(params, key, maxLength) {
  const raw = params.get(key);
  if (raw === null || raw === "") return undefined;
  const value = raw.trim();
  if (!value || value.length > maxLength) invalidRef(`${key} 无效`);
  return value;
}

function readFilters(params) {
  const filters = {};

  const vertical = readTextParam(params, "vertical", 64);
  if (vertical !== undefined) filters.vertical = vertical;

  const source = readTextParam(params, "source", 64);
  if (source !== undefined) filters.source = source;

  const since = readTextParam(params, "since", 64);
  if (since !== undefined) filters.since = since;

  const eventType = readTextParam(params, "event_type", 64);
  if (eventType !== undefined) {
    if (!EVENT_TYPES.has(eventType)) invalidRef("未知 event_type");
    filters.event_type = eventType;
  }

  return filters;
}

function readLimit(params) {
  const raw = params.get("limit");
  if (raw === null || raw === "") return DEFAULT_LIMIT;
  if (!/^\d+$/.test(raw)) invalidRef("limit 必须为正整数");
  const limit = Number(raw);
  if (limit < 1 || limit > MAX_LIMIT) invalidRef(`limit 必须在 1-${MAX_LIMIT}`);
  return limit;
}

function readCursor(params) {
  const raw = params.get("cursor");
  if (raw === null || raw === "") return undefined;
  if (raw.length > 100) invalidRef("cursor 过长");
  return raw;
}

function readNextCursor(payload) {
  if (typeof payload.next_cursor !== "string" || !payload.next_cursor) return null;
  return payload.next_cursor;
}

async function readLatest(params, ctx, signal) {
  const limit = readLimit(params);
  const filters = readFilters(params);
  const cursor = readCursor(params);

  const args = { ...filters, limit };
  if (cursor !== undefined) args.cursor = cursor;

  const payload = await callTool(ctx, "get_latest_news", args, signal);
  const items = readItems(payload).map(normalizeItem);
  const next = readNextCursor(payload);
  const data = { items, next_cursor: next };

  if (!next) return { type: "news", data };

  const nextRef = makeNewsRef("latest", { ...filters, limit, cursor: next });
  return {
    type: "news",
    data,
    links: { next: { ref: nextRef, text: "更早的新闻" } },
  };
}

async function readSearch(params, ctx, signal) {
  const q = (params.get("q") ?? "").trim();
  if (!q || q.length > MAX_QUERY_CHARS) invalidRef("q 必须为 1-200 个字符");

  const limit = readLimit(params);
  const filters = readFilters(params);
  const payload = await callTool(ctx, "search_news", { query: q, ...filters, limit }, signal);
  const items = readItems(payload).map(normalizeItem);

  return {
    type: "news",
    data: { query: q, items, next_cursor: null },
  };
}

function decodeBase64Json(token) {
  if (typeof token !== "string" || token.length === 0 || token.length > MAX_TOKEN_CHARS) {
    invalidRef("新闻标识无效");
  }
  if (!/^[A-Za-z0-9_-]+$/.test(token)) invalidRef("新闻标识格式无效");
  try {
    return JSON.parse(Buffer.from(token, "base64url").toString("utf8"));
  } catch {
    invalidRef("新闻标识无法解析");
  }
}

function tokenUrl(parsed) {
  if (!parsed || typeof parsed.u !== "string" || typeof parsed.t !== "string") {
    invalidRef("新闻标识缺少字段");
  }
  if (parsed.u.length > 2048 || parsed.t.length > 1000) invalidRef("新闻标识过长");
  return normalizeUrl(parsed.u);
}

function decodeItemToken(token) {
  const parsed = decodeBase64Json(token);
  const url = tokenUrl(parsed);
  if (!url) invalidRef("新闻 URL 无效");
  return { url, title: parsed.t };
}

function titleQuery(title) {
  const cleaned = String(title ?? "")
    .replace(/[^\p{L}\p{N}\s]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned.slice(0, MAX_QUERY_CHARS).trim();
}

function linkToEvent(eventType) {
  if (typeof eventType !== "string" || !EVENT_TYPES.has(eventType)) return undefined;
  return {
    event: {
      ref: eventRef(eventType),
      text: `事件类型 ${eventType}`,
    },
  };
}

async function readItem(params, ctx, signal) {
  const target = decodeItemToken(params.get("k"));
  const query = titleQuery(target.title);
  if (!query) invalidRef("新闻引用缺少可检索标题");

  const payload = await callTool(ctx, "search_news", { query, limit: MAX_LIMIT }, signal);
  const wanted = normalizeUrl(target.url);
  const matches = readItems(payload)
    .map(normalizeItem)
    .filter((item) => normalizeUrl(item.url) === wanted);

  if (matches.length !== 1) {
    if (matches.length === 0) notFound("未找到指定新闻");
    notFound("匹配到多条新闻，无法唯一定位");
  }

  const data = { items: [matches[0]], next_cursor: null };
  const links = linkToEvent(matches[0].event_type);
  return links ? { type: "news", data, links } : { type: "news", data };
}

async function resolveNews(value, ctx, signal) {
  const params = new URLSearchParams(`mode=${value}`);
  const mode = params.get("mode");

  if (mode === "latest") return readLatest(params, ctx, signal);
  if (mode === "search") return readSearch(params, ctx, signal);
  if (mode === "item") return readItem(params, ctx, signal);
  invalidRef("未知 news 读取模式");
}

function eventCount(payload, type) {
  const counts = payload.event_types;
  if (!isObject(counts)) upstreamFail("上游事件统计格式无效");
  if (!Object.prototype.hasOwnProperty.call(counts, type)) return 0;
  const value = Number(counts[type]);
  if (!Number.isFinite(value)) upstreamFail("上游事件计数无效");
  return value;
}

async function resolveEvent(value, ctx, signal) {
  let type;
  try {
    type = decodeURIComponent(value).trim();
  } catch {
    invalidRef("事件引用无效");
  }

  if (!EVENT_TYPES.has(type)) notFound("未知事件类型");

  const payload = await callTool(ctx, "get_feed_stats", {}, signal);
  const count = eventCount(payload, type);
  const total = Number(payload.total);
  const data = {
    event_type: type,
    count,
    total: Number.isFinite(total) ? total : null,
  };

  const newsRef = makeNewsRef("latest", {
    event_type: type,
    limit: DEFAULT_LIMIT,
  });

  return {
    type: "event",
    data,
    links: {
      news: {
        ref: newsRef,
        text: `按事件类型 ${type} 查看新闻`,
      },
    },
  };
}

export async function resolve(address, context, ctx) {
  if (typeof address !== "string") invalidRef();
  const separator = address.indexOf("=");
  if (separator < 1) invalidRef();

  const type = address.slice(0, separator);
  const value = address.slice(separator + 1);
  const signal = context?.signal;

  if (type === "news") return resolveNews(value, ctx, signal);
  if (type === "event") return resolveEvent(value, ctx, signal);
  invalidRef("未知对象类型");
}

function searchResultText(item) {
  const fields = [
    item.title,
    item.source,
    item.published_at,
    item.vertical,
    item.event_type,
    item.significance,
    item.url,
    item.excerpt,
  ];
  return singleLine(fields.filter(isPresent).join(" | "));
}

async function runSearch(query, options, ctx) {
  const q = typeof query === "string" ? query.trim() : "";
  if (!q) fail("INVALID_QUERY", "query 不能为空");
  if (q.length > MAX_QUERY_CHARS) fail("INVALID_QUERY", "query 不能超过 200 个字符");

  const recall = Number(options?.recallLimit);
  const limit = Number.isFinite(recall)
    ? Math.min(MAX_LIMIT, Math.max(1, Math.trunc(recall)))
    : DEFAULT_LIMIT;

  const payload = await callTool(ctx, "search_news", { query: q, limit }, options?.signal);
  return readItems(payload)
    .map(normalizeItem)
    .map((item) => ({
      ref: item.ref,
      text: searchResultText(item),
    }));
}

function errorMessage(error) {
  const text = error instanceof Error ? error.message : String(error);
  return singleLine(text).slice(0, 300) || "搜索失败";
}

export const engine = {
  id: "gateway.search:nexus-ai-news-0f3e8083",
  group: "gateway.search",
  name: "nexus-ai-news-0f3e8083",
  displayName: "Nexus AI 新闻",
  capabilities: () => [
    {
      category: "general",
      requiresQuery: true,
      examples: ["AI funding rounds", "open-weight reasoning model", "robotics launch"],
    },
  ],
  runtime: {
    kind: "search",
    async search(query, options, ctx) {
      const startedAt = Date.now();
      try {
        const results = await runSearch(query, options, ctx);
        return { ok: true, latencyMs: Date.now() - startedAt, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - startedAt,
          error: { kind: "api", message: errorMessage(error) },
        };
      }
    },
  },
};
