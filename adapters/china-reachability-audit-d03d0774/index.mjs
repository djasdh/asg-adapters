const TYPES = {
  reachability: {
    tool: "china_reachability",
    args: (url) => ({ urls: [url] }),
    check: checkReachability,
  },
  x402_compliance: {
    tool: "x402_endpoint_check",
    args: (url) => ({ url }),
    check: checkX402,
  },
};

function fail(message, code) {
  return Object.assign(new Error(message), { code });
}

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function messageOf(error) {
  return error instanceof Error ? error.message : String(error);
}

function parseAddress(address) {
  const match = /^(reachability|x402_compliance)=(.+)$/.exec(String(address ?? ""));
  if (!match) {
    throw fail("地址应为 reachability=<URL> 或 x402_compliance=<URL>", "OBJECT_INVALID_REF");
  }

  let url;
  try {
    url = decodeURIComponent(match[2]);
  } catch {
    throw fail("地址中的 URL 编码无效", "OBJECT_INVALID_REF");
  }

  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw fail("地址中的 URL 不是绝对 URL", "OBJECT_INVALID_REF");
  }

  if (!["http:", "https:"].includes(parsed.protocol)) {
    throw fail("只支持 http(s) URL", "OBJECT_INVALID_REF");
  }
  if (/\s/.test(url)) {
    throw fail("URL 不能包含空白字符", "OBJECT_INVALID_REF");
  }

  return { type: match[1], url };
}

function textOf(result) {
  if (!result || !Array.isArray(result.content)) return "";
  return result.content
    .filter((part) => part && part.type === "text" && typeof part.text === "string")
    .map((part) => part.text)
    .join("\n")
    .trim();
}

function parseJsonLoose(text) {
  if (!text) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    // 上游可能把 JSON 放在说明文字中，继续尝试截取。
  }

  const start = text.search(/[\[{]/);
  const end = Math.max(text.lastIndexOf("}"), text.lastIndexOf("]"));
  if (start < 0 || end <= start) return undefined;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return undefined;
  }
}

function toObject(value) {
  if (isPlainObject(value)) return value;
  if (Array.isArray(value)) return { items: value };
  if (typeof value === "string" && value.trim()) return { text: value.trim() };
  return undefined;
}

function extractData(result) {
  if (result?.structuredContent !== undefined) {
    const structured = toObject(result.structuredContent);
    if (structured) return structured;
  }

  const text = textOf(result);
  if (!text) return undefined;
  const parsed = parseJsonLoose(text);
  return toObject(parsed === undefined ? text : parsed);
}

function hasRow(data) {
  const rows = Array.isArray(data.results) ? data.results : data.items;
  return Array.isArray(rows) && rows.length > 0 && isPlainObject(rows[0]);
}

function isMeasurement(data) {
  return ["http_code", "ms", "verdict", "reachable", "status"].some((key) => key in data);
}

function isReachability(data) {
  return typeof data.text === "string" || hasRow(data) || isMeasurement(data);
}

function reasonOf(data, fallback) {
  return typeof data.error === "string" && data.error.trim()
    ? data.error.trim().slice(0, 500)
    : fallback;
}

function checkReachability(data) {
  if (isReachability(data)) return;
  if (data.ok === false) {
    throw fail(reasonOf(data, "上游未能完成测量"), "OBJECT_READ_FAILED");
  }
  throw fail("上游返回不是可达性测量结果", "OBJECT_READ_FAILED");
}

function checkX402(data) {
  if (Object.keys(data).length === 0) {
    throw fail("上游返回空结果", "OBJECT_READ_FAILED");
  }
}

async function read(type, url, ctx) {
  const spec = TYPES[type];
  let result;
  try {
    result = await ctx.mcp.call(spec.tool, spec.args(url));
  } catch (error) {
    throw fail(`调用上游 ${spec.tool} 失败：${messageOf(error)}`, "OBJECT_READ_FAILED");
  }

  if (!result) {
    throw fail("上游未返回结果", "OBJECT_READ_FAILED");
  }
  if (result.isError) {
    const message = textOf(result) || "上游工具返回错误";
    throw fail(message.slice(0, 500), "OBJECT_READ_FAILED");
  }

  const data = extractData(result);
  if (!data) {
    throw fail("上游返回为空", "OBJECT_READ_FAILED");
  }
  spec.check(data);
  return data;
}

export async function resolve(address, _options, ctx) {
  if (!ctx || !ctx.mcp || typeof ctx.mcp.call !== "function") {
    throw fail("缺少 mcp 读取上下文", "OBJECT_READ_FAILED");
  }

  const { type, url } = parseAddress(address);
  const data = await read(type, url, ctx);
  return { type, data };
}
