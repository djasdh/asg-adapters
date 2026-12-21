const REF_PATTERN = /^profile=(@?[A-Za-z0-9_]{1,15})$/;
const META_KEYS = new Set(["success", "ok"]);
const AUTH_PATTERN = /unauthori[sz]ed|forbidden|api[_ ]?key|authentication|401|403/i;
const MISSING_PATTERN = /not found|no (?:x )?profile|unknown handle|404/i;

function fail(message, code) {
  return Object.assign(new Error(message), { code });
}

function resultText(result) {
  const parts = Array.isArray(result?.content) ? result.content : [];
  return parts
    .filter((part) => part && part.type === "text" && typeof part.text === "string")
    .map((part) => part.text)
    .join("\n");
}

function toolFailure(result) {
  const text = resultText(result);
  if (AUTH_PATTERN.test(text)) {
    return fail("上游要求有效的 Scrapely 凭据", "OBJECT_AUTH_REQUIRED");
  }
  if (MISSING_PATTERN.test(text)) {
    return fail("未找到该 X 资料", "OBJECT_NOT_FOUND");
  }
  return fail("上游资料工具调用失败", "OBJECT_UPSTREAM_ERROR");
}

function readPayload(result) {
  if (result?.isError) throw toolFailure(result);
  if (result?.structuredContent != null) return result.structuredContent;

  const text = resultText(result);
  if (!text) throw fail("上游未返回资料", "OBJECT_UPSTREAM_INVALID");
  try {
    return JSON.parse(text);
  } catch {
    throw fail("上游返回内容不是有效 JSON", "OBJECT_UPSTREAM_INVALID");
  }
}

function profileFrom(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw fail("上游返回的资料格式无效", "OBJECT_UPSTREAM_INVALID");
  }

  for (const key of ["profile", "user", "data"]) {
    const value = payload[key];
    if (value === null) throw fail("未找到该 X 资料", "OBJECT_NOT_FOUND");
    if (value && typeof value === "object" && !Array.isArray(value)) return value;
  }
  return payload;
}

function assertProfile(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw fail("上游返回的资料格式无效", "OBJECT_UPSTREAM_INVALID");
  }
  if (data.success === false || data.ok === false || data.error) {
    throw fail("上游未能返回该资料", "OBJECT_NOT_FOUND");
  }
  const hasField = Object.keys(data).some((key) => !META_KEYS.has(key));
  if (!hasField) throw fail("上游未返回有效资料字段", "OBJECT_UPSTREAM_INVALID");
}

export async function resolve(address, { signal, version }, ctx) {
  const match = REF_PATTERN.exec(String(address ?? ""));
  if (!match) {
    throw fail("未知地址，格式应为 profile=<X 用户名>", "OBJECT_INVALID_REF");
  }

  const handle = match[1].replace(/^@/, "");
  let result;
  try {
    result = await ctx.mcp.call("scrapely_enrich_profile", { handle });
  } catch (cause) {
    const detail = String(cause?.message || "未知错误");
    const code = AUTH_PATTERN.test(detail)
      ? "OBJECT_AUTH_REQUIRED"
      : cause?.name === "AbortError"
        ? "OBJECT_TIMEOUT"
        : "OBJECT_UPSTREAM_ERROR";
    throw fail(`调用上游失败：${detail}`, code);
  }

  const data = profileFrom(readPayload(result));
  assertProfile(data);
  return { type: "profile", data };
}
