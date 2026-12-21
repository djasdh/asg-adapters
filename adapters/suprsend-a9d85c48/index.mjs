const SPECS = {
  user: {
    tool: "get_user",
    arg: "distinct_id",
    envelopes: ["user", "data", "result"]
  },
  workflow: {
    tool: "get_workflow",
    arg: "slug",
    envelopes: ["workflow", "data", "result"]
  },
  notification: {
    tool: "get_notification_log",
    arg: "id",
    envelopes: ["notification", "notification_log", "data", "result"]
  }
};

function invalidRef(message) {
  return Object.assign(new Error(message || "无效的 SuprSend 对象地址"), {
    code: "OBJECT_INVALID_REF"
  });
}

function upstreamError(message) {
  const text = String(message || "");
  const lower = text.toLowerCase();

  if (/(unauthor|forbidden|oauth|auth|401|403|token|login|permission)/.test(lower)) {
    return Object.assign(new Error("读取 SuprSend 对象失败：上游要求 OAuth 登录或有效访问令牌"), {
      code: "OBJECT_AUTH_REQUIRED"
    });
  }

  if (/(404|not[\s_-]*found|no such|does not exist)/.test(lower)) {
    return Object.assign(new Error("读取 SuprSend 对象失败：对象不存在"), {
      code: "OBJECT_NOT_FOUND"
    });
  }

  return Object.assign(
    new Error("读取 SuprSend 对象失败" + (text ? "：" + text : "")),
    { code: "OBJECT_UPSTREAM_ERROR" }
  );
}

function parseAddress(address) {
  if (typeof address !== "string") {
    throw invalidRef();
  }

  const separator = address.indexOf("=");
  if (separator <= 0) {
    throw invalidRef();
  }

  const type = address.slice(0, separator);
  const raw = address.slice(separator + 1);

  if (!Object.prototype.hasOwnProperty.call(SPECS, type) || !raw) {
    throw invalidRef("未知对象类型或缺少对象标识");
  }

  let value;
  try {
    value = decodeURIComponent(raw);
  } catch {
    throw invalidRef("对象标识不是合法的 URL 编码");
  }

  if (!value) {
    throw invalidRef("对象标识为空");
  }

  return { type, value };
}

function decodePayload(result) {
  if (result && result.structuredContent && typeof result.structuredContent === "object") {
    return result.structuredContent;
  }

  const content = Array.isArray(result && result.content) ? result.content : [];
  const textPart = content.find(
    (part) => part && part.type === "text" && typeof part.text === "string"
  );

  if (!textPart) {
    throw upstreamError("上游响应缺少 JSON 内容");
  }

  try {
    return JSON.parse(textPart.text);
  } catch {
    throw upstreamError("上游文本内容不是合法 JSON");
  }
}

function unwrapPayload(payload, envelopes) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return payload;
  }

  for (const key of envelopes) {
    const value = payload[key];
    if (value && typeof value === "object" && !Array.isArray(value)) {
      return value;
    }
  }

  return payload;
}

function isErrorResult(result) {
  return Boolean(result && result.isError);
}

function errorMessageOf(result) {
  if (result && result.structuredContent && result.structuredContent.message) {
    return result.structuredContent.message;
  }

  const content = Array.isArray(result && result.content) ? result.content : [];
  const textPart = content.find(
    (part) => part && part.type === "text" && typeof part.text === "string"
  );

  return textPart ? textPart.text : "未知上游错误";
}

export async function resolve(address, options, ctx) {
  const { type, value } = parseAddress(address);
  const spec = SPECS[type];
  const signal = options && options.signal;

  let result;
  try {
    result = await ctx.mcp.call(
      spec.tool,
      { [spec.arg]: value },
      { signal }
    );
  } catch (error) {
    throw upstreamError(error && error.message ? error.message : String(error));
  }

  if (isErrorResult(result)) {
    throw upstreamError(errorMessageOf(result));
  }

  const payload = decodePayload(result);
  const data = unwrapPayload(payload, spec.envelopes);

  if (data === undefined || data === null) {
    throw Object.assign(new Error("读取 SuprSend 对象失败：上游未返回对象数据"), {
      code: "OBJECT_NOT_FOUND"
    });
  }

  return { type, data };
}
