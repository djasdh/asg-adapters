const ADAPTER = "firmkit-c0f012bc";
const SEARCH_GROUP = "gateway.search";
const SEARCH_NAME = ADAPTER;
const DEFAULT_RECALL_LIMIT = 10;
const MAX_RECALL_LIMIT = 50;

function objectError(code, message) {
  return Object.assign(new Error(message), { code });
}

function oneLine(value, max = 400) {
  const text = String(value ?? "")
    .replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return text.length > max ? text.slice(0, max - 1) + "…" : text;
}

function contentText(result) {
  if (!result || !Array.isArray(result.content)) return "";
  for (const part of result.content) {
    if (part && typeof part.text === "string" && part.text.trim()) return part.text;
  }
  return "";
}

function errorKind(message) {
  if (/401|403|unauthori[sz]ed|unauthenticated|not authenticated|invalid token|missing token|oauth|登录|授权|凭据/i.test(message)) {
    return "OBJECT_AUTH_REQUIRED";
  }
  if (/not found|no such|does not exist|unknown company|no company|不存在|找不到/i.test(message)) {
    return "OBJECT_NOT_FOUND";
  }
  return undefined;
}

function upstreamFailure(message) {
  const text = oneLine(message || "上游调用失败", 500);
  const code = errorKind(text);
  return code ? objectError(code, text) : new Error(text);
}

function parseJsonResult(result) {
  if (result && result.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }
  const text = contentText(result);
  if (!text) throw upstreamFailure("上游返回空内容");
  try {
    return JSON.parse(text);
  } catch (error) {
    throw upstreamFailure(text);
  }
}

async function callReadTool(ctx, name, args) {
  const result = await ctx.mcp.call(name, args);
  if (!result) throw upstreamFailure("上游无响应");
  if (result.isError) throw upstreamFailure(contentText(result) || "上游工具返回错误");
  return parseJsonResult(result);
}

function normalizeResolveError(error) {
  if (error && error.code) return error;
  const text = oneLine(error?.message || "读取失败", 500);
  const code = errorKind(text);
  return code ? objectError(code, text) : error;
}

function decodeIdentifier(raw) {
  try {
    const value = decodeURIComponent(raw);
    if (!value || /[\u0000-\u001f\u007f]/.test(value)) throw new Error("bad identifier");
    return value;
  } catch (error) {
    throw objectError("OBJECT_INVALID_REF", "公司标识格式无效");
  }
}

function companyIdent(record) {
  if (typeof record === "string") return record.trim();
  if (!record || typeof record !== "object") return "";
  for (const key of ["slug", "id", "companyId", "company_id"]) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return value.trim();
    if (typeof value === "number" && Number.isFinite(value)) return String(value);
  }
  return "";
}

function companyLabel(record) {
  if (typeof record === "string") return record;
  if (!record || typeof record !== "object") return "";
  for (const key of ["name", "title", "slug", "id"]) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "";
}

function verifyCompany(data, wanted) {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw upstreamFailure("上游公司档案格式无法解析");
  }
  const company = data.company && typeof data.company === "object" ? data.company : data;
  const ids = ["slug", "id", "companyId", "company_id"]
    .map((key) => company[key])
    .filter((value) => typeof value === "string" || typeof value === "number")
    .map((value) => String(value));
  if (ids.length && !ids.includes(wanted)) {
    throw objectError("OBJECT_NOT_FOUND", "未找到指定公司或无权访问");
  }
  return data;
}

export async function resolve(address, _meta, ctx) {
  const match = /^company=(.+)$/.exec(address);
  if (!match) throw objectError("OBJECT_INVALID_REF", "未知地址");
  const wanted = decodeIdentifier(match[1]);
  try {
    const data = await callReadTool(ctx, "whoami", { company: wanted });
    verifyCompany(data, wanted);
    return { type: "company", data };
  } catch (error) {
    throw normalizeResolveError(error);
  }
}

function extractCompanies(data) {
  if (Array.isArray(data)) return data;
  if (data && typeof data === "object") {
    for (const key of ["companies", "items", "results"]) {
      if (Array.isArray(data[key])) return data[key];
    }
  }
  throw upstreamFailure("上游公司列表格式无法解析");
}

function recallLimit(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return DEFAULT_RECALL_LIMIT;
  return Math.min(Math.floor(number), MAX_RECALL_LIMIT);
}

function companyHaystack(record) {
  if (typeof record === "string") return record.toLowerCase();
  const keys = ["name", "title", "slug", "id", "domain", "website", "description"];
  const parts = keys
    .map((key) => record && record[key])
    .filter((value) => typeof value === "string" || typeof value === "number")
    .map((value) => String(value));
  return parts.join(" ").toLowerCase();
}

function matchesQuery(record, tokens) {
  if (!tokens.length) return true;
  const haystack = companyHaystack(record);
  return tokens.every((token) => haystack.includes(token));
}

function candidateOf(record) {
  const ident = companyIdent(record);
  if (!ident) return null;
  const label = companyLabel(record) || ident;
  return {
    ref: `${ADAPTER}@company=${encodeURIComponent(ident)}`,
    text: oneLine(`${label} (${ident})`, 400)
  };
}

async function runSearch(query, options, ctx) {
  const started = Date.now();
  try {
    const data = await callReadTool(ctx, "listCompanies", {});
    const companies = extractCompanies(data);
    const tokens = oneLine(query, 200).toLowerCase().split(" ").filter(Boolean);
    const limit = recallLimit(options?.recallLimit);
    const results = companies
      .filter((record) => matchesQuery(record, tokens))
      .map(candidateOf)
      .filter(Boolean)
      .slice(0, limit);
    return { ok: true, latencyMs: Date.now() - started, results };
  } catch (error) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      error: { kind: "api", message: oneLine(error?.message || "搜索失败", 500) }
    };
  }
}

export const engine = {
  id: `${SEARCH_GROUP}:${SEARCH_NAME}`,
  group: SEARCH_GROUP,
  name: SEARCH_NAME,
  displayName: "Firmkit 公司",
  capabilities: () => [
    {
      category: "general",
      requiresQuery: true,
      examples: ["acme", "my company"]
    }
  ],
  runtime: {
    kind: "search",
    search: runSearch
  }
};
