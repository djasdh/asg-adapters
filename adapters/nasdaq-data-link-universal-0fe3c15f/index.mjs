const REF = /^table=([A-Za-z0-9][A-Za-z0-9._/-]{0,127})$/;

function coded(message, code) {
  return Object.assign(new Error(message), { code });
}

function classify(message) {
  const text = String(message ?? "").toLowerCase();
  if (/(unauthor|forbidden|auth|token|api[\s_-]?key|credential|login|permission|401|403)/.test(text)) {
    return "OBJECT_AUTH_REQUIRED";
  }
  if (/(not[\s_-]?found|404|no such|does not exist|unknown (table|code|dataset)|不存在)/.test(text)) {
    return "OBJECT_NOT_FOUND";
  }
  return "OBJECT_UPSTREAM_ERROR";
}

function textContent(response) {
  if (!Array.isArray(response?.content)) return "";
  return response.content
    .filter((part) => part?.type === "text" && typeof part.text === "string")
    .map((part) => part.text)
    .join("\n");
}

function upstreamError(response) {
  const message = textContent(response) || "上游工具返回错误";
  throw coded(`上游读取失败：${message.slice(0, 300)}`, classify(message));
}

function parsePayload(response) {
  const structured = response?.structuredContent;
  if (structured && typeof structured === "object") return structured;
  const text = textContent(response);
  if (!text) throw coded("上游未返回可解析的数据", "OBJECT_INVALID_RESPONSE");
  try {
    return JSON.parse(text);
  } catch {
    throw coded("上游返回内容不是可解析的 JSON", "OBJECT_INVALID_RESPONSE");
  }
}

function normalizeTable(value) {
  if (Array.isArray(value)) {
    return value.length > 0 ? { items: value } : null;
  }
  if (!value || typeof value !== "object") return null;
  if (value.ok === false && value.error) {
    const message = typeof value.error === "string"
      ? value.error
      : value.error.message ?? "上游返回失败结果";
    throw coded(`上游读取失败：${String(message).slice(0, 300)}`, classify(message));
  }
  return Object.keys(value).length > 0 ? value : null;
}

export async function resolve(address, _options, ctx) {
  const match = REF.exec(String(address ?? ""));
  if (!match) throw coded("地址格式无效，应为 table=<表代码>", "OBJECT_INVALID_REF");

  let response;
  try {
    response = await ctx.mcp.call("nasdaq_table", { id: match[1] });
  } catch (error) {
    if (String(error?.code ?? "").startsWith("OBJECT_")) throw error;
    const message = error?.message ?? "上游调用异常";
    throw coded(`上游调用失败：${message.slice(0, 300)}`, classify(message));
  }

  if (response?.isError) upstreamError(response);
  const data = normalizeTable(parsePayload(response));
  if (!data) throw coded(`未找到表 ${match[1]} 的可读数据`, "OBJECT_NOT_FOUND");
  return { type: "table", data };
}
