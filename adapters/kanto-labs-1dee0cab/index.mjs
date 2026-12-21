const TOOL = "extract_video_frames";
const ADDRESS_PATTERN = /^video=([^\s]+)$/;

function failure(code, message) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function invalidRef(message) {
  return failure("OBJECT_INVALID_REF", message);
}

function videoUrlFromAddress(address) {
  const match = ADDRESS_PATTERN.exec(address);
  if (!match) throw invalidRef("地址应为 video=<编码后的 http(s) 视频 URL>");

  let decoded;
  try {
    decoded = decodeURIComponent(match[1]);
  } catch {
    throw invalidRef("视频 URL 的百分号编码无效");
  }

  let url;
  try {
    url = new URL(decoded);
  } catch {
    throw invalidRef("视频 URL 格式无效");
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw invalidRef("仅支持 http 或 https 视频 URL");
  }
  return url.href;
}

function textOf(result) {
  if (!result || !Array.isArray(result.content)) return "";
  return result.content
    .filter((item) => item && item.type === "text" && typeof item.text === "string")
    .map((item) => item.text)
    .join("\n")
    .trim();
}

function upstreamFailure(result) {
  const text = textOf(result) || "上游工具返回错误";
  const message = `读取失败：${text.slice(0, 500)}`;
  if (/APIFY_TOKEN|apify token|unauthori[sz]ed|invalid token|\b401\b/i.test(text)) {
    return failure("OBJECT_AUTH_REQUIRED", message);
  }
  return failure(undefined, message);
}

function parseData(result) {
  if (result.structuredContent && typeof result.structuredContent === "object") {
    return result.structuredContent;
  }

  const text = textOf(result);
  if (!text) throw failure(undefined, "上游未返回可解析内容");

  if (text[0] === "{" || text[0] === "[") {
    try {
      const value = JSON.parse(text);
      if (value && typeof value === "object") {
        return Array.isArray(value) ? { items: value } : value;
      }
    } catch {
      // 非 JSON 文本按原文保留。
    }
  }
  return { text };
}

export async function resolve(address, _options, ctx) {
  const videoUrl = videoUrlFromAddress(address);
  const result = await ctx.mcp.call(TOOL, { videoUrls: [videoUrl] });
  if (!result || result.isError) throw upstreamFailure(result);
  return { type: "video", data: parseData(result) };
}
