// Bilibili MCP 适配器：只通过宿主 ctx.mcp.call 调用上游已绑定的单工具 MCP 来源。

const PLUGIN_ID = "bilibili-mcp";
const ENGINE_ID = "gateway.search:bilibili-mcp";
const BV_RE = /^BV[0-9A-Za-z]{10}$/;
const UID_RE = /^[1-9][0-9]{0,15}$/;
const AUTH_RE = /未登录|登录|credential|unauthorized/i;
const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 50;
const UPSTREAM_CODE_RE = /^[A-Za-z0-9._:\-\[\]]{1,64}$/;

const SOURCE_IDS = new Map([
  ["search", "bilibili_mcp_search"],
  ["video", "bilibili_mcp_video"],
  ["comments", "bilibili_mcp_comments"],
  ["subtitle", "bilibili_mcp_subtitle"],
  ["danmaku", "bilibili_mcp_danmaku"],
  ["user", "bilibili_mcp_user"],
]);

const VALID_CATEGORIES = new Set([
  "invalid_request",
  "authentication",
  "permission_denied",
  "rate_limited",
  "quota_exhausted",
  "timeout",
  "cancelled",
  "network",
  "unsupported",
  "unavailable",
  "protocol_error",
  "invalid_response",
  "unknown",
]);

const SPECIAL_ERROR_CODES = new Map([
  ["MCP_ABORTED", "cancelled"],
  ["MCP_TIMEOUT", "timeout"],
  ["MCP_SOURCE_DENIED", "unsupported"],
  ["MCP_SOURCE_UNAVAILABLE", "unavailable"],
]);

const FAILURE_MESSAGES = new Map([
  ["cancelled", "搜索已取消"],
  ["timeout", "上游调用超时"],
  ["network", "上游网络请求失败"],
  ["authentication", "需要在上游完成 B 站登录后重试"],
  ["permission_denied", "无权访问上游资源"],
  ["rate_limited", "上游请求过于频繁，请稍后重试"],
  ["quota_exhausted", "上游额度已耗尽"],
  ["unsupported", "所需上游能力或 MCP 来源未授权"],
  ["unavailable", "上游服务暂不可用"],
  ["protocol_error", "上游协议错误"],
  ["invalid_response", "上游返回内容无法解析或结构异常"],
  ["invalid_request", "上游请求参数不被接受"],
  ["unknown", "上游调用失败"],
]);

const OBJECT_FAILURES = new Map([
  ["cancelled", ["OBJECT_ABORTED", "对象读取已取消"]],
  ["timeout", ["OBJECT_TIMEOUT", "对象读取超时"]],
  ["network", ["OBJECT_NETWORK", "上游网络请求失败"]],
  ["authentication", ["OBJECT_AUTH_REQUIRED", "需要在上游完成 B 站登录后重试"]],
  ["permission_denied", ["OBJECT_AUTH_REQUIRED", "无权访问上游资源"]],
  ["rate_limited", ["OBJECT_RATE_LIMITED", "上游请求过于频繁，请稍后重试"]],
  ["quota_exhausted", ["OBJECT_QUOTA_EXHAUSTED", "上游额度已耗尽"]],
  ["unsupported", ["OBJECT_DENIED", "所需 MCP 来源未授权，请检查扩展 mcp_sources 配置"]],
  ["unavailable", ["OBJECT_UNAVAILABLE", "上游服务暂不可用"]],
  ["protocol_error", ["OBJECT_UPSTREAM", "上游协议错误"]],
  ["invalid_response", ["OBJECT_INVALID_RESULT", "上游返回内容无法解析或结构异常"]],
  ["invalid_request", ["OBJECT_UPSTREAM", "上游请求参数不被接受"]],
  ["business", ["OBJECT_NOT_FOUND", "上游未返回可用对象内容"]],
  ["unknown", ["OBJECT_UPSTREAM", "上游调用失败"]],
]);

const VIDEO_FIELDS = ["aid", "title", "description", "author", "duration", "pages", "tags", "stat"];
const SUBTITLE_FIELDS = ["title", "language", "segments", "text"];
const USER_FIELDS = [
  "name", "sign", "level", "face", "fans", "following", "likes",
  "archive_view", "article_view", "is_senior_member", "top_photo",
];

function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function textOf(value) {
  return typeof value === "string" ? value.trim() : "";
}

function elapsed(started) {
  return Math.max(0, Date.now() - started);
}

function validCategory(value) {
  return typeof value === "string" && VALID_CATEGORIES.has(value) ? value : undefined;
}

function normalizeFailureCategory(value) {
  if (value === "business") return "unknown";
  return validCategory(value) ?? "unknown";
}

function validStatus(value) {
  return Number.isInteger(value) && value >= 100 && value <= 599;
}

function statusFact(source) {
  return validStatus(source?.status) ? { status: source.status } : {};
}

function retryableFact(source) {
  return typeof source?.retryable === "boolean" ? { retryable: source.retryable } : {};
}

function retryAfterFact(source) {
  const value = source?.retryAfterMs;
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? { retryAfterMs: value }
    : {};
}

function upstreamCodeFact(source) {
  const value = source?.upstreamCode;
  return typeof value === "string" && UPSTREAM_CODE_RE.test(value.trim())
    ? { upstreamCode: value.trim() }
    : {};
}

function kindFor(category) {
  if (category === "timeout") return "timeout";
  if (category === "network") return "network";
  if (category === "authentication" || category === "permission_denied") return "auth";
  return "api";
}

function failureMessage(category) {
  return FAILURE_MESSAGES.get(category) ?? "上游调用失败";
}

function failureResult(failure, started) {
  const category = normalizeFailureCategory(failure?.category);
  return {
    ok: false,
    latencyMs: elapsed(started),
    error: {
      kind: kindFor(category),
      category,
      message: failureMessage(category),
      ...statusFact(failure),
      ...retryableFact(failure),
      ...retryAfterFact(failure),
      ...upstreamCodeFact(failure),
    },
  };
}

function objectError(code, message) {
  const error = new Error(message);
  error.name = "BilibiliMcpObjectError";
  error.code = code;
  return error;
}

function objectFailureError(failure) {
  const entry = OBJECT_FAILURES.get(failure?.category) ?? OBJECT_FAILURES.get("unknown");
  return objectError(entry[0], entry[1]);
}

function invalidResultError() {
  return objectError("OBJECT_INVALID_RESULT", "上游返回内容结构异常");
}

function collectContentText(result) {
  const content = result?.content;
  if (!Array.isArray(content)) return "";
  const parts = [];
  for (const item of content) {
    if (isRecord(item) && item.type === "text" && typeof item.text === "string") {
      parts.push(item.text);
    }
  }
  return parts.join("\n");
}

function tryJsonRecord(text) {
  try {
    const value = JSON.parse(text);
    return isRecord(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

function parsePayload(result) {
  const text = collectContentText(result).trim();
  const parsed = text ? tryJsonRecord(text) : undefined;
  if (parsed) return { ok: true, value: parsed };
  const structured = result?.structuredContent;
  if (isRecord(structured)) return { ok: true, value: structured };
  return { ok: false };
}

function businessError(payload) {
  const raw = typeof payload.error === "string" ? payload.error : "";
  return { category: AUTH_RE.test(raw) ? "authentication" : "business" };
}

function businessFailure(payload) {
  if (payload.success === false) return businessError(payload);
  if (typeof payload.error === "string" && payload.error.trim()) return businessError(payload);
  return undefined;
}

function parseToolResult(result) {
  if (result?.isError === true) {
    const auth = AUTH_RE.test(collectContentText(result));
    return { ok: false, failure: { category: auth ? "authentication" : "unknown" } };
  }
  const parsed = parsePayload(result);
  if (!parsed.ok) return { ok: false, failure: { category: "invalid_response" } };
  const business = businessFailure(parsed.value);
  if (business) return { ok: false, failure: business };
  return { ok: true, payload: parsed.value };
}

function categoryFromError(error) {
  const special = SPECIAL_ERROR_CODES.get(error?.code);
  if (special) return special;
  return validCategory(error?.category) ?? "unknown";
}

function failureFromThrown(error, signal) {
  if (signal?.aborted || error?.name === "AbortError") return { category: "cancelled" };
  if (error?.name === "TimeoutError") return { category: "timeout" };
  return {
    category: categoryFromError(error),
    ...statusFact(error),
    ...retryableFact(error),
    ...retryAfterFact(error),
    ...upstreamCodeFact(error),
  };
}

async function callMcp(mcp, sourceId, args, signal) {
  try {
    return { ok: true, result: await mcp.call(sourceId, args) };
  } catch (error) {
    return { ok: false, failure: failureFromThrown(error, signal) };
  }
}

function isAborted(signal) {
  return Boolean(signal && signal.aborted);
}

async function runTool(ctx, sourceId, args, signal) {
  if (isAborted(signal)) return { ok: false, failure: { category: "cancelled" } };
  const mcp = ctx && ctx.mcp;
  if (!mcp || typeof mcp.call !== "function") {
    return { ok: false, failure: { category: "unavailable" } };
  }
  const called = await callMcp(mcp, sourceId, args, signal);
  if (!called.ok) return called;
  if (isAborted(signal)) return { ok: false, failure: { category: "cancelled" } };
  return parseToolResult(called.result);
}

function limitOf(options) {
  const raw = options?.recallLimit;
  if (typeof raw !== "number" || !Number.isFinite(raw)) return DEFAULT_LIMIT;
  return Math.min(MAX_LIMIT, Math.max(1, Math.floor(raw)));
}

function validBvid(value) {
  return typeof value === "string" && BV_RE.test(value) ? value : undefined;
}

function numberText(value) {
  return typeof value === "number" && Number.isFinite(value) ? String(value) : "";
}

function searchText(item) {
  const author = textOf(item.author);
  return [textOf(item.title), author ? `UP主：${author}` : "", textOf(item.description)]
    .filter(Boolean)
    .join("\n");
}

function candidateFromItem(item) {
  if (!isRecord(item)) return undefined;
  const bvid = validBvid(item.bvid);
  if (!bvid) return undefined;
  const text = searchText(item);
  if (!text) return undefined;
  return { ref: `${PLUGIN_ID}@video=${bvid}`, text };
}

function metadataParts(item) {
  const pairs = [
    ["UP主", textOf(item.author)],
    ["播放", numberText(item.play)],
    ["评论", numberText(item.review)],
    ["弹幕", numberText(item.danmaku)],
    ["时长", textOf(item.duration)],
  ];
  const parts = [];
  for (const [label, value] of pairs) {
    if (value) parts.push(`${label} ${value}`);
  }
  return parts;
}

function displayFromItem(item) {
  const title = textOf(item.title);
  const content = metadataParts(item).join(" · ");
  return {
    ...(title ? { title } : {}),
    ...(content ? { content } : {}),
  };
}

function candidatesFromSearch(payload, started) {
  if (!Array.isArray(payload.videos)) return failureResult({ category: "invalid_response" }, started);
  const results = [];
  const items = [];
  for (const item of payload.videos) {
    const candidate = candidateFromItem(item);
    if (!candidate) continue;
    results.push(candidate);
    items.push(displayFromItem(item));
  }
  return {
    ok: true,
    results,
    latencyMs: elapsed(started),
    ...(items.length > 0 ? { display: { items } } : {}),
  };
}

async function executeSearch(query, options, ctx, started) {
  const keyword = textOf(query);
  if (!keyword) return { ok: true, results: [], latencyMs: elapsed(started) };
  const args = { keyword, num: limitOf(options), order: "totalrank" };
  const outcome = await runTool(ctx, SOURCE_IDS.get("search"), args, options?.signal);
  if (!outcome.ok) return failureResult(outcome.failure, started);
  return candidatesFromSearch(outcome.payload, started);
}

function searchVideos(query, options, ctx) {
  return executeSearch(query, options, ctx, Date.now());
}

function assertBvid(payload, bvid) {
  if (payload.bvid !== bvid) {
    throw objectError("OBJECT_INVALID_RESULT", "上游返回的视频标识不一致");
  }
}

function copyFields(payload, fields, base) {
  const data = { ...base };
  for (const field of fields) {
    if (Object.hasOwn(payload, field)) data[field] = payload[field];
  }
  return data;
}

function videoLink(bvid) {
  return { video: { ref: `${PLUGIN_ID}@video=${bvid}`, text: "视频详情" } };
}

function videoLinks(bvid) {
  return {
    comments: { ref: `${PLUGIN_ID}@comments=${bvid}`, text: "视频评论集合" },
    subtitle: { ref: `${PLUGIN_ID}@subtitle=${bvid}`, text: "视频字幕" },
    danmaku: { ref: `${PLUGIN_ID}@danmaku=${bvid}`, text: "视频弹幕集合" },
  };
}

function buildVideoObject(bvid, payload) {
  assertBvid(payload, bvid);
  const base = { bvid, url: `https://www.bilibili.com/video/${bvid}` };
  return {
    type: "video",
    data: copyFields(payload, VIDEO_FIELDS, base),
    links: videoLinks(bvid),
  };
}

function collectionData(payload, bvid, field) {
  const items = payload[field];
  if (!Array.isArray(items)) throw invalidResultError();
  const count = Number.isInteger(payload.count) && payload.count >= 0 ? payload.count : items.length;
  return { bvid, count, [field]: items };
}

function buildCommentsObject(bvid, payload) {
  assertBvid(payload, bvid);
  return {
    type: "video.comments",
    data: collectionData(payload, bvid, "comments"),
    links: videoLink(bvid),
  };
}

function buildSubtitleObject(bvid, payload) {
  assertBvid(payload, bvid);
  if (typeof payload.text !== "string") throw objectError("OBJECT_NOT_FOUND", "该视频没有可用字幕");
  return {
    type: "video.subtitle",
    data: copyFields(payload, SUBTITLE_FIELDS, { bvid }),
    links: videoLink(bvid),
  };
}

function buildDanmakuObject(bvid, payload) {
  assertBvid(payload, bvid);
  return {
    type: "video.danmaku",
    data: collectionData(payload, bvid, "danmakus"),
    links: videoLink(bvid),
  };
}

function buildUserObject(uidText, payload) {
  const uid = Number(uidText);
  if (Number(payload.uid) !== uid) {
    throw objectError("OBJECT_INVALID_RESULT", "上游返回的用户标识不一致");
  }
  return { type: "user", data: copyFields(payload, USER_FIELDS, { uid }) };
}

const ADDRESS_SPECS = new Map([
  ["video", { pattern: BV_RE, build: buildVideoObject }],
  ["comments", { pattern: BV_RE, build: buildCommentsObject }],
  ["subtitle", { pattern: BV_RE, build: buildSubtitleObject }],
  ["danmaku", { pattern: BV_RE, build: buildDanmakuObject }],
  ["user", { pattern: UID_RE, build: buildUserObject }],
]);

function argsForAddress(kind, value) {
  if (kind === "user") return { uid: Number(value) };
  if (kind === "comments") return { bvid: value, num: 30 };
  if (kind === "danmaku") return { bvid: value, num: 100 };
  return { bvid: value };
}

function parseAddress(address) {
  if (typeof address !== "string") return undefined;
  const cut = address.indexOf("=");
  if (cut <= 0) return undefined;
  const kind = address.slice(0, cut);
  const value = address.slice(cut + 1);
  const spec = ADDRESS_SPECS.get(kind);
  if (!spec || !spec.pattern.test(value)) return undefined;
  return { kind, value, spec };
}

export async function resolve(address, options, ctx) {
  const parsed = parseAddress(address);
  if (!parsed) {
    throw objectError(
      "OBJECT_INVALID_REF",
      "无效的对象地址，请使用 video=<bvid>、comments=<bvid>、subtitle=<bvid>、danmaku=<bvid> 或 user=<uid>",
    );
  }
  const args = argsForAddress(parsed.kind, parsed.value);
  const outcome = await runTool(ctx, SOURCE_IDS.get(parsed.kind), args, options?.signal);
  if (!outcome.ok) throw objectFailureError(outcome.failure);
  return parsed.spec.build(parsed.value, outcome.payload);
}

function capabilities() {
  return [
    {
      category: "videos",
      requiresQuery: true,
      description: "按关键词在哔哩哔哩搜索视频",
      aliases: ["B站视频", "哔哩哔哩视频", "bilibili video"],
      examples: ["AI Agent 教程"],
      recall: { mode: "count", defaultLimit: DEFAULT_LIMIT, maxLimit: MAX_LIMIT },
    },
  ];
}

export const engine = {
  id: ENGINE_ID,
  group: "gateway.search",
  name: "bilibili-mcp",
  displayName: "B站视频（Bilibili MCP）",
  description: "通过 Bilibili MCP 按关键词搜索哔哩哔哩视频",
  runtime: { kind: "search", search: searchVideos },
  capabilities,
};
