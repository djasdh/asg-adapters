const CATALOGS = Object.freeze({
  image_models: "aetherwave_list_image_models",
  video_models: "aetherwave_list_video_models",
  master_presets: "aetherwave_list_master_presets",
  characters: "aetherwave_list_characters",
});

const ACCOUNT_TOOL = "aetherwave_balance";
const AUTH_PATTERN = /(401|403|unauthori[sz]ed|forbidden|api[_ ]?key|invalid token|authentication)/i;
const NOT_FOUND_PATTERN = /(404|not found|does not exist|no such)/i;

function errorWithCode(message, code) {
  return Object.assign(new Error(message), { code });
}

function textOf(result) {
  if (!Array.isArray(result?.content)) return "";
  for (const part of result.content) {
    if (part?.type === "text" && typeof part.text === "string") return part.text;
  }
  return "";
}

function decodeResult(result) {
  if (result.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }
  const text = textOf(result);
  if (!text) throw new Error("AetherWave 上游响应缺少结构化数据或文本内容");
  try {
    return JSON.parse(text);
  } catch {
    throw new Error("AetherWave 上游文本内容不是合法的 JSON");
  }
}

function upstreamError(result) {
  const message = textOf(result).trim() || "未提供错误详情";
  if (AUTH_PATTERN.test(message)) {
    return errorWithCode("AetherWave 需要有效的 AETHERWAVE_API_KEY，或当前密钥无权读取该数据", "OBJECT_AUTH_REQUIRED");
  }
  if (NOT_FOUND_PATTERN.test(message)) {
    return errorWithCode(`AetherWave 上游未找到资源: ${message.slice(0, 300)}`, "OBJECT_NOT_FOUND");
  }
  return errorWithCode(`AetherWave 上游错误: ${message.slice(0, 300)}`, "OBJECT_UNAVAILABLE");
}

function callError(err) {
  const message = err instanceof Error ? err.message : String(err);
  const code = AUTH_PATTERN.test(message) ? "OBJECT_AUTH_REQUIRED" : "OBJECT_UNAVAILABLE";
  return errorWithCode(`无法调用 AetherWave 上游: ${message}`, code);
}

async function callRead(tool, ctx) {
  let result;
  try {
    result = await ctx.mcp.call(tool, {});
  } catch (err) {
    throw callError(err);
  }
  if (!result || typeof result !== "object") {
    throw new Error("AetherWave 上游返回了无效的 MCP 响应");
  }
  if (result.isError) throw upstreamError(result);
  const data = decodeResult(result);
  if (data === null || typeof data !== "object") {
    throw new Error("AetherWave 上游响应不是对象或数组");
  }
  return data;
}

export async function resolve(address, _options, ctx) {
  const catalog = /^catalog=([a-z][a-z0-9_]*)$/.exec(address);
  if (catalog) {
    const name = catalog[1];
    if (!Object.hasOwn(CATALOGS, name)) {
      throw errorWithCode(`未知的 AetherWave 目录: ${name}`, "OBJECT_INVALID_REF");
    }
    return { type: "catalog", data: await callRead(CATALOGS[name], ctx) };
  }

  if (address === "account=default") {
    return { type: "account", data: await callRead(ACCOUNT_TOOL, ctx) };
  }

  throw errorWithCode("不支持的地址；可用 catalog=<name> 或 account=default", "OBJECT_INVALID_REF");
}
