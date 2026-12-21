const ADAPTER_ID = "vaquill-ai-legal-data-d59fc438";
const REF_PREFIX = `${ADAPTER_ID}@law=`;
const LAW_ADDRESS = /^law=(us|in):([A-Za-z0-9][A-Za-z0-9._-]*)$/;
const ACT_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const SEARCH_SOURCES = [
  { jurisdiction: "us", tool: "vaquill_us_search" },
  { jurisdiction: "in", tool: "vaquill_in_search" }
];
const READ_TOOLS = {
  us: "vaquill_us_fetch",
  in: "vaquill_in_fetch"
};

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function firstText(result) {
  const blocks = Array.isArray(result?.content) ? result.content : [];
  for (const block of blocks) {
    if (block && typeof block.text === "string" && block.text.trim()) {
      return block.text;
    }
  }
  return "";
}

function upstreamMessage(result) {
  const text = firstText(result).replace(/\s+/g, " ").trim();
  return text ? text.slice(0, 500) : "上游工具返回错误";
}

function classifyUpstreamError(message) {
  if (/(?:^|\b)401\b|unauthori[sz]ed|api key|credential|凭据|认证/i.test(message)) {
    return "OBJECT_AUTH_REQUIRED";
  }
  if (/(?:^|\b)404\b|not found|no case|unknown id|could not resolve|不存在|找不到/i.test(message)) {
    return "OBJECT_NOT_FOUND";
  }
  return "OBJECT_READ_FAILED";
}

function unwrapToolResult(result) {
  if (!isRecord(result)) {
    throw fail("OBJECT_READ_FAILED", "上游没有返回可解析的结果");
  }
  if (result.isError) {
    const message = upstreamMessage(result);
    throw fail(classifyUpstreamError(message), message);
  }
  if (isRecord(result.structuredContent)) {
    return result.structuredContent;
  }
  const text = firstText(result);
  if (!text) {
    throw fail("OBJECT_READ_FAILED", "上游结果为空");
  }
  try {
    return JSON.parse(text);
  } catch {
    throw fail("OBJECT_READ_FAILED", "上游结果不是 JSON");
  }
}

function textOr(value, fallback) {
  return typeof value === "string" && value.trim() ? value.trim() : fallback;
}

function normalizeLaw(jurisdiction, requestedId, payload) {
  if (!isRecord(payload)) {
    throw fail("OBJECT_READ_FAILED", "上游法律记录格式异常");
  }
  const id = textOr(payload.id, requestedId);
  const title = textOr(payload.title, id);
  const text = textOr(payload.text, "");
  const url = textOr(payload.url, "");
  const metadata = isRecord(payload.metadata) ? payload.metadata : {};
  return { jurisdiction, id, title, text, url, metadata };
}

function cleanInline(value, maxLength = 500) {
  if (typeof value !== "string") {
    return "";
  }
  const text = value.replace(/\s+/g, " ").trim();
  return text.length > maxLength ? `${text.slice(0, maxLength - 1)}…` : text;
}

function firstNonEmptyString(...values) {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) {
      return value;
    }
  }
  return "";
}

function resultsArray(payload) {
  if (Array.isArray(payload)) {
    return payload;
  }
  if (Array.isArray(payload?.results)) {
    return payload.results;
  }
  if (Array.isArray(payload?.data?.results)) {
    return payload.data.results;
  }
  return [];
}

function toCandidate(row, jurisdiction) {
  if (!isRecord(row)) {
    return null;
  }
  const id = firstNonEmptyString(row.id).trim();
  if (!ACT_ID.test(id)) {
    return null;
  }
  const title = cleanInline(firstNonEmptyString(row.title, row.sectionTitle, row.citation, id), 240) || id;
  const snippet = cleanInline(firstNonEmptyString(row.snippet, row.excerpt, row.content), 600);
  return {
    ref: `${REF_PREFIX}${jurisdiction}:${id}`,
    text: snippet ? `${title} — ${snippet}` : title
  };
}

function normalizeLimit(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 1) {
    return 10;
  }
  return Math.min(Math.floor(number), 50);
}

async function runSource(source, query, ctx) {
  const result = await ctx.mcp.call(source.tool, { query });
  const payload = unwrapToolResult(result);
  return resultsArray(payload)
    .map((row) => toCandidate(row, source.jurisdiction))
    .filter(Boolean);
}

function interleave(lists, limit) {
  const output = [];
  for (let index = 0; output.length < limit; index += 1) {
    const before = output.length;
    for (const list of lists) {
      if (index < list.length && output.length < limit) {
        output.push(list[index]);
      }
    }
    if (output.length === before) {
      break;
    }
  }
  return output;
}

function failureText(outcomes) {
  const messages = outcomes
    .filter((item) => item.status === "rejected")
    .map((item) => cleanInline(item.reason?.message || "", 240))
    .filter(Boolean);
  return [...new Set(messages)].join("；") || "上游搜索失败";
}

export async function resolve(address, { signal, version }, ctx) {
  const match = LAW_ADDRESS.exec(address);
  if (!match) {
    throw fail("OBJECT_INVALID_REF", "未知法律对象地址；应为 law=us:<actId> 或 law=in:<actId>");
  }
  const jurisdiction = match[1];
  const actId = match[2];
  let raw;
  try {
    raw = await ctx.mcp.call(READ_TOOLS[jurisdiction], { id: actId });
  } catch (error) {
    const message = cleanInline(error?.message || "上游读取失败", 300);
    throw fail(classifyUpstreamError(message), message);
  }
  const payload = unwrapToolResult(raw);
  return { type: "law", data: normalizeLaw(jurisdiction, actId, payload) };
}

export const engine = {
  id: "gateway.search:vaquill",
  group: "gateway.search",
  name: "vaquill",
  displayName: "Vaquill 法律",
  capabilities: () => [
    {
      category: "general",
      requiresQuery: true,
      examples: [
        "42 U.S.C. 1983 excessive force",
        "Indian Penal Code theft"
      ]
    }
  ],
  runtime: {
    kind: "search",
    async search(query, options, ctx) {
      const started = Date.now();
      const q = typeof query === "string" ? query.trim() : "";
      if (!q) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: "api", message: "搜索词不能为空" }
        };
      }
      const limit = normalizeLimit(options?.recallLimit);
      const outcomes = await Promise.allSettled(
        SEARCH_SOURCES.map((source) => runSource(source, q, ctx))
      );
      const lists = outcomes
        .filter((item) => item.status === "fulfilled")
        .map((item) => item.value);
      if (!lists.length) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: "api", message: failureText(outcomes) }
        };
      }
      const results = interleave(lists, limit);
      if (!results.length && outcomes.some((item) => item.status === "rejected")) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: "api", message: failureText(outcomes) }
        };
      }
      return { ok: true, latencyMs: Date.now() - started, results };
    }
  }
};
