const REF_PATTERN =
  /^mcp-2027-pto-maximizer-china-bonus-tax-o-cec5f018@subtitle=([A-Za-z0-9][A-Za-z0-9._-]{0,63})$/;

const SOURCE = "pto_subtitle";
const SINGLETON_ID = "default";

function adapterError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function normalizePayload(value) {
  if (value === null || value === undefined) return null;
  if (Array.isArray(value)) return { items: value };
  if (typeof value === "object") return value;
  return { text: String(value) };
}

function extractText(result) {
  if (!result || !Array.isArray(result.content)) return "";
  return result.content
    .filter((block) => block && block.type === "text" && typeof block.text === "string")
    .map((block) => block.text)
    .join("\n")
    .trim();
}

function readPayload(result) {
  if (!result) {
    throw adapterError("OBJECT_UPSTREAM_ERROR", "上游未返回结果");
  }
  if (result.isError) {
    const detail = extractText(result).slice(0, 200);
    throw adapterError(
      "OBJECT_UPSTREAM_ERROR",
      detail ? `上游工具返回错误：${detail}` : "上游工具返回错误"
    );
  }
  if (result.structuredContent !== undefined) {
    const payload = normalizePayload(result.structuredContent);
    if (!payload) throw adapterError("OBJECT_NOT_FOUND", "未读取到 subtitle 对象");
    return payload;
  }
  const text = extractText(result);
  if (!text) {
    throw adapterError("OBJECT_UPSTREAM_ERROR", "上游响应缺少可解析内容");
  }
  try {
    const parsed = JSON.parse(text);
    const payload = normalizePayload(parsed);
    if (!payload) throw adapterError("OBJECT_NOT_FOUND", "未读取到 subtitle 对象");
    return payload;
  } catch (error) {
    if (error && error.code) throw error;
    return { text };
  }
}

export async function resolve(address, _options, ctx) {
  const match = REF_PATTERN.exec(address);
  if (!match) {
    throw adapterError("OBJECT_INVALID_REF", "未知的 subtitle 地址格式");
  }
  if (match[1] !== SINGLETON_ID) {
    throw adapterError("OBJECT_NOT_FOUND", "上游仅提供 default 字幕对象");
  }
  const result = await ctx.mcp.call(SOURCE, {});
  return { type: "subtitle", data: readPayload(result) };
}
