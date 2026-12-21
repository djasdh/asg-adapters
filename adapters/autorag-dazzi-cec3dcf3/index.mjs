const ADAPTER_ID = "autorag-dazzi-cec3dcf3";
const ENGINE_NAME = ADAPTER_ID;
const SEARCH_TOOL = "autorag_dazzi_search";
const READ_TOOL = "autorag_dazzi_read";
const DEFAULT_TOP_K = 10;
const MAX_TOP_K = 100;
const READ_PAGE_LINES = 200;
const MAX_SNIPPET_CHARS = 1200;

function createError(message, code) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function extractPayload(result) {
  if (
    result &&
    result.structuredContent &&
    typeof result.structuredContent === "object" &&
    !Array.isArray(result.structuredContent)
  ) {
    return result.structuredContent;
  }
  const content = result && Array.isArray(result.content) ? result.content : [];
  for (const item of content) {
    if (!item || typeof item.text !== "string") continue;
    try {
      const parsed = JSON.parse(item.text);
      if (parsed && typeof parsed === "object") return parsed;
    } catch {
      // 非 JSON 文本留给错误消息提取。
    }
  }
  return undefined;
}

function resultText(result) {
  const content = result && Array.isArray(result.content) ? result.content : [];
  const parts = [];
  for (const item of content) {
    if (item && typeof item.text === "string" && item.text.trim() !== "") {
      parts.push(item.text.trim());
    }
  }
  return parts.join(" ").slice(0, 600);
}

function throwFailure(payload, result) {
  const message =
    (payload && typeof payload.message === "string" && payload.message.trim() !== "" && payload.message) ||
    (payload && typeof payload.error === "string" && payload.error.trim() !== "" && payload.error) ||
    resultText(result) ||
    "AutoRAG 上游返回错误";
  const hint = `${payload && payload.errorCode ? payload.errorCode : ""} ${message}`;
  if (/auth|oauth|unauthor|forbidden|token|401|403/i.test(hint)) {
    throw createError(message, "OBJECT_AUTH_REQUIRED");
  }
  if (/not[-_ ]?found|missing|enoent|不存在/i.test(hint)) {
    throw createError(message, "OBJECT_NOT_FOUND");
  }
  throw createError(message, "OBJECT_READ_FAILED");
}

function unwrap(result) {
  if (!result) throw createError("AutoRAG 上游没有返回结果", "OBJECT_READ_FAILED");
  if (result.isError) throwFailure(extractPayload(result), result);
  const payload = extractPayload(result);
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw createError("AutoRAG 上游响应不是 JSON 对象", "OBJECT_READ_FAILED");
  }
  if (payload.ok === false) throwFailure(payload, result);
  return payload;
}

function decodePath(encoded) {
  let path;
  try {
    path = decodeURIComponent(encoded);
  } catch {
    throw createError("文件地址中的路径编码无效", "OBJECT_INVALID_REF");
  }
  if (path.trim() === "" || path.includes("\0")) {
    throw createError("文件地址中的路径为空或包含非法字符", "OBJECT_INVALID_REF");
  }
  return path;
}

function normalizeLimit(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return DEFAULT_TOP_K;
  return Math.min(MAX_TOP_K, Math.max(1, Math.floor(number)));
}

function oneLine(value) {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

function buildSearchText(item, index) {
  const parts = [`${index + 1}.`];
  const source = oneLine(item.source);
  if (source) parts.push(source);
  if (typeof item.score === "number" && Number.isFinite(item.score)) {
    parts.push(`score=${item.score}`);
  }
  const snippet = oneLine(item.content);
  if (snippet) parts.push(snippet.slice(0, MAX_SNIPPET_CHARS));
  return parts.join(" ");
}

function toSearchResults(payload, limit) {
  const rows = Array.isArray(payload.results) ? payload.results : [];
  const results = [];
  for (const [index, item] of rows.entries()) {
    if (!item || typeof item !== "object") continue;
    const source = typeof item.source === "string" ? item.source.trim() : "";
    if (!source) continue;
    results.push({
      ref: `${ADAPTER_ID}@file=${encodeURIComponent(source)}`,
      text: buildSearchText(item, index),
    });
    if (results.length >= limit) break;
  }
  return results;
}

export async function resolve(address, _context, ctx) {
  const match = /^file=(.+)$/.exec(String(address));
  if (!match) throw createError("未知地址，应为 file=<percent-encoded path>", "OBJECT_INVALID_REF");
  const path = decodePath(match[1]);
  const result = await ctx.mcp.call(READ_TOOL, {
    path,
    offset: 1,
    limit: READ_PAGE_LINES,
  });
  const data = unwrap(result);
  return { type: "file", data };
}

export const engine = {
  id: `gateway.search:${ENGINE_NAME}`,
  group: "gateway.search",
  name: ENGINE_NAME,
  displayName: "AutoRAG / Dazzi 本地知识库",
  capabilities: () => [
    {
      category: "general",
      requiresQuery: true,
      examples: ["季度预算会议的决定", "部署手册中的回滚步骤", "邮件里关于合同续签的讨论"],
    },
  ],
  runtime: {
    kind: "search",
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const text = typeof query === "string" ? query.trim() : "";
        if (text === "") throw new Error("查询不能为空");
        const topK = normalizeLimit(options && options.recallLimit);
        const result = await ctx.mcp.call(SEARCH_TOOL, { query: text, topK });
        const payload = unwrap(result);
        return {
          ok: true,
          latencyMs: Date.now() - started,
          results: toSearchResults(payload, topK),
        };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: {
            kind: "api",
            message: error instanceof Error ? error.message : String(error),
          },
        };
      }
    },
  },
};
