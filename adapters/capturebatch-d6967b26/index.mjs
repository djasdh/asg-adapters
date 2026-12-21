const PREFIX = "capturebatch-d6967b26@";
const HISTORY_TOOL = "get_url_history";
const CAPTURE_TOOL = "get_capture";
const TIME_KEYS = ["captured_at", "capturedAt", "created_at", "createdAt", "timestamp", "date", "run_date", "runDate", "at"];
const LIST_KEYS = ["captures", "history", "items", "results", "entries"];

function failure(message, code) {
  return Object.assign(new Error(message), { code });
}

function responseText(response) {
  if (!Array.isArray(response?.content)) return "";
  return response.content
    .filter((part) => part && part.type === "text" && typeof part.text === "string")
    .map((part) => part.text)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

function readResult(response) {
  if (!response) throw failure("上游未返回结果", "OBJECT_UPSTREAM_ERROR");
  if (response.isError) {
    const message = responseText(response) || "上游调用失败";
    const auth = /(auth|oauth|sign[ -]?in|unauthor|forbidden|401)/i.test(message);
    throw failure(message, auth ? "OBJECT_AUTH_REQUIRED" : "OBJECT_UPSTREAM_ERROR");
  }
  if (response.structuredContent !== undefined && response.structuredContent !== null) {
    return response.structuredContent;
  }
  const text = responseText(response);
  if (!text) throw failure("上游响应没有可解析的内容", "OBJECT_UPSTREAM_ERROR");
  try {
    return JSON.parse(text);
  } catch {
    throw failure("上游响应不是有效 JSON", "OBJECT_UPSTREAM_ERROR");
  }
}

function listCaptures(data) {
  if (Array.isArray(data)) return data;
  for (const key of LIST_KEYS) {
    if (Array.isArray(data?.[key])) return data[key];
  }
  throw failure("网页历史响应中没有截图记录数组", "OBJECT_UPSTREAM_ERROR");
}

function timestampOf(capture) {
  let value;
  for (const key of TIME_KEYS) {
    if (capture?.[key] !== undefined && capture[key] !== null) {
      value = capture[key];
      break;
    }
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return value < 100000000000 ? value * 1000 : value;
  }
  if (typeof value !== "string") return Number.NaN;
  return Date.parse(value);
}

function deviceOf(capture) {
  const value = capture?.device ?? capture?.device_type ?? capture?.deviceType ?? capture?.viewport ?? "";
  const text = String(value).toLowerCase();
  if (text.includes("desktop")) return "desktop";
  if (text.includes("mobile")) return "mobile";
  return "";
}

function captureIdOf(capture) {
  const value = capture?.capture_id ?? capture?.captureId ?? capture?.id ?? capture?.uuid;
  return value === undefined || value === null ? "" : String(value);
}

function isHttpUrl(value) {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function decodeUrlPart(value) {
  try {
    const decoded = decodeURIComponent(value);
    if (!isHttpUrl(decoded)) throw new Error("not http");
    return decoded;
  } catch {
    throw failure("截图地址中的 URL 无效", "OBJECT_INVALID_REF");
  }
}

function decodeRef(address) {
  let value = String(address ?? "");
  if (value.startsWith(PREFIX)) value = value.slice(PREFIX.length);
  const match = /^screenshot=([^@]+)@([^@]+?)(?:@(desktop|mobile))?$/.exec(value);
  if (!match) {
    throw failure("截图地址格式应为 screenshot=<编码URL>@<ISO时间>[@desktop|mobile]", "OBJECT_INVALID_REF");
  }
  const url = decodeUrlPart(match[1]);
  const timestamp = Date.parse(match[2]);
  if (!Number.isFinite(timestamp)) throw failure("截图地址中的时间无效", "OBJECT_INVALID_REF");
  return { url, timestamp, device: match[3] || "" };
}

function screenshotRef(url, timestamp, device) {
  const iso = new Date(timestamp).toISOString();
  const suffix = device ? `@${device}` : "";
  return `screenshot=${encodeURIComponent(url)}@${iso}${suffix}`;
}

async function fetchHistory(url, ctx) {
  const response = await ctx.mcp.call(HISTORY_TOOL, { url });
  return listCaptures(readResult(response));
}

async function fetchCapture(captureId, ctx) {
  const response = await ctx.mcp.call(CAPTURE_TOOL, { capture_id: captureId });
  return readResult(response);
}

export async function resolve(address, { version } = {}, ctx) {
  const ref = decodeRef(address);
  const captures = await fetchHistory(ref.url, ctx);
  const matches = captures.filter((capture) => {
    const timeMatches = timestampOf(capture) === ref.timestamp;
    const deviceMatches = !ref.device || deviceOf(capture) === ref.device;
    return timeMatches && deviceMatches;
  });
  if (matches.length !== 1) {
    const message = matches.length ? "同一时间与设备存在多条截图记录，无法唯一定位" : "未找到该网页在指定时间与设备的截图";
    throw failure(message, "OBJECT_NOT_FOUND");
  }
  const captureId = captureIdOf(matches[0]);
  if (!captureId) throw failure("截图记录缺少上游内部 ID", "OBJECT_NOT_FOUND");
  const data = await fetchCapture(captureId, ctx);
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw failure("get_capture 响应不是对象", "OBJECT_UPSTREAM_ERROR");
  }
  return { type: "screenshot", data };
}

function resultText(url, timestamp, capture) {
  const device = deviceOf(capture) || "未标注设备";
  const status = capture?.status ?? capture?.state ?? "状态未提供";
  const parts = [url, new Date(timestamp).toISOString(), device, String(status)];
  return parts.join(" | ").replace(/\s+/g, " ").trim();
}

function candidateResults(url, captures, recallLimit) {
  const limit = Number.isInteger(recallLimit) && recallLimit > 0 ? Math.min(recallLimit, 100) : 20;
  const seen = new Set();
  const results = [];
  for (const capture of captures) {
    const timestamp = timestampOf(capture);
    if (!Number.isFinite(timestamp)) continue;
    const device = deviceOf(capture);
    const ref = screenshotRef(url, timestamp, device);
    if (seen.has(ref)) continue;
    seen.add(ref);
    results.push({ ref, text: resultText(url, timestamp, capture) });
    if (results.length >= limit) break;
  }
  return results;
}

export const engine = {
  id: "gateway.search:capturebatch-d6967b26",
  group: "gateway.search",
  name: "capturebatch-d6967b26",
  displayName: "CaptureBatch 网页历史截图",
  capabilities: () => [
    {
      category: "general",
      requiresQuery: true,
      examples: ["https://example.com"]
    }
  ],
  runtime: {
    kind: "search",
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const url = String(query ?? "").trim();
        if (!isHttpUrl(url)) {
          throw failure("查询必须是完整的 http(s) 网页 URL", "OBJECT_INVALID_REF");
        }
        const captures = await fetchHistory(url, ctx);
        const results = candidateResults(url, captures, options?.recallLimit);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: "api", message: error?.message || "CaptureBatch 查询失败" }
        };
      }
    }
  }
};
