import { domainToASCII } from "node:url";

const TYPES = new Set(["page", "domain", "email", "certificate"]);
const RISK_LEVELS = new Set(["high", "medium", "low"]);

const AUTH_RE = /unauthori[sz]ed|payment(?:\s+is)?\s+required|payment failed|api[-_ ]?key|monthly credits?|subscription|invalid_token|authentication required/i;
const NOT_FOUND_RE = /\b404\b|not found|no such host|nxdomain|enotfound|unknown tool/i;

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function invalidRef(message) {
  return fail("OBJECT_INVALID_REF", message);
}

function badShape(type) {
  return fail("OBJECT_UPSTREAM_ERROR", `上游返回的 ${type} 数据格式不符合预期`);
}

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isString(value) {
  return typeof value === "string";
}

function isNullableString(value) {
  return value === null || typeof value === "string";
}

function isNullableNumber(value) {
  return value === null || (typeof value === "number" && Number.isFinite(value));
}

function isNullableBoolean(value) {
  return value === null || typeof value === "boolean";
}

function isStringArray(value) {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function fieldsHaveTypes(obj, spec) {
  return Object.entries(spec).every(([key, check]) => check(obj[key]));
}

function decodeRefValue(raw) {
  try {
    return decodeURIComponent(raw);
  } catch {
    throw invalidRef("对象地址包含无效的百分号编码");
  }
}

function parseAddress(address) {
  if (typeof address !== "string") {
    throw invalidRef("对象地址必须是字符串");
  }
  const separator = address.indexOf("=");
  if (separator <= 0) {
    throw invalidRef("对象地址必须形如 <type>=<value>");
  }
  const type = address.slice(0, separator);
  if (!TYPES.has(type)) {
    throw invalidRef(`不支持的对象类型：${type}`);
  }
  const raw = address.slice(separator + 1);
  if (raw.length === 0 || raw.length > 4096) {
    throw invalidRef("对象地址的值长度无效");
  }
  const value = decodeRefValue(raw);
  if (!value.trim()) {
    throw invalidRef("对象地址的值不能为空");
  }
  return { type, value };
}

function hasForbiddenHostChars(raw) {
  return /[\s/?#@:\[\]\\]/.test(raw);
}

function isDnsLabel(label) {
  return /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label);
}

function validAsciiHost(ascii) {
  if (!ascii || ascii.length > 253) {
    return false;
  }
  const labels = ascii.split(".");
  if (labels.length < 2) {
    return false;
  }
  return labels.every(isDnsLabel);
}

function normalizeHost(value) {
  const raw = value.trim().toLowerCase().replace(/\.$/, "");
  if (!raw || hasForbiddenHostChars(raw)) {
    throw invalidRef("主机名不能包含协议、路径、端口、用户信息或空白");
  }
  const ascii = domainToASCII(raw);
  if (!validAsciiHost(ascii)) {
    throw invalidRef("主机名格式无效，必须是至少两段的裸域名");
  }
  return ascii;
}

function parseAbsoluteUrl(value) {
  try {
    return new URL(value);
  } catch {
    throw invalidRef("page 必须是绝对 http(s) URL");
  }
}

function isHttpUrl(url) {
  return url.protocol === "http:" || url.protocol === "https:";
}

function normalizePageUrl(value) {
  if (value.length > 2048) {
    throw invalidRef("page URL 超过 2048 字符");
  }
  const url = parseAbsoluteUrl(value);
  if (!isHttpUrl(url) || url.username || url.password) {
    throw invalidRef("page 只接受不带用户信息的 http(s) URL");
  }
  url.hash = "";
  return url.toString();
}

function normalizeEmail(value) {
  const email = value.trim();
  if (!email || email.length > 254 || /[\r\n\0]/.test(email)) {
    throw invalidRef("email 输入为空、超过 254 字符或含控制字符");
  }
  return email;
}

function validPage(data) {
  return isRecord(data)
    && typeof data.sourceUrl === "string"
    && typeof data.title === "string"
    && typeof data.content === "string";
}

function validWhois(whois) {
  if (!isRecord(whois)) {
    return false;
  }
  if (typeof whois.error === "string") {
    return true;
  }
  return fieldsHaveTypes(whois, {
    registrar: isNullableString,
    createdDate: isNullableString,
    expiryDate: isNullableString,
    daysRemaining: isNullableNumber,
    expired: isNullableBoolean,
    whoisServer: isNullableString,
  });
}

function validDns(dns) {
  if (!isRecord(dns)) {
    return false;
  }
  return fieldsHaveTypes(dns, {
    nameservers: isStringArray,
    a: isStringArray,
    aaaa: isStringArray,
    mx: isStringArray,
    spf: isNullableString,
    dmarc: isNullableString,
    dkimSelectorChecked: isString,
    dkim: isNullableString,
    issues: isStringArray,
  });
}

function validDomain(data) {
  return isRecord(data)
    && typeof data.domain === "string"
    && validWhois(data.whois)
    && validDns(data.dns);
}

function validEmailBase(data) {
  return isRecord(data)
    && typeof data.email === "string"
    && typeof data.syntaxValid === "boolean"
    && isStringArray(data.issues);
}

function validEmailFlags(data) {
  return isNullableBoolean(data.hasMx)
    && isNullableBoolean(data.isDisposable)
    && isNullableBoolean(data.isRoleAccount);
}

function validEmailDetails(data) {
  return typeof data.domain === "string"
    && isStringArray(data.mxHosts)
    && RISK_LEVELS.has(data.deliverabilityRisk);
}

function validEmail(data) {
  if (!validEmailBase(data) || !validEmailFlags(data)) {
    return false;
  }
  if (!data.syntaxValid) {
    return true;
  }
  return validEmailDetails(data);
}

function validSubject(value) {
  return typeof value === "string" || (Array.isArray(value) && value.every((item) => typeof item === "string"));
}

function validCertIdentity(data) {
  return isRecord(data) && typeof data.hostname === "string" && Number.isInteger(data.port);
}

function validCertNames(data) {
  return validSubject(data.subject)
    && validSubject(data.issuer)
    && typeof data.validFrom === "string"
    && typeof data.validTo === "string";
}

function validCertValidity(data) {
  return typeof data.daysRemaining === "number"
    && Number.isFinite(data.daysRemaining)
    && typeof data.expired === "boolean";
}

function validCertificate(data) {
  return validCertIdentity(data) && validCertNames(data) && validCertValidity(data);
}

function isTextPart(part) {
  return isRecord(part) && part.type === "text" && typeof part.text === "string";
}

function extractText(result) {
  if (!Array.isArray(result.content)) {
    return "";
  }
  return result.content.filter(isTextPart).map((part) => part.text).join("\n");
}

function parseToolPayload(result, text) {
  if (result.structuredContent !== undefined) {
    if (!isRecord(result.structuredContent)) {
      throw fail("OBJECT_UPSTREAM_ERROR", "上游 structuredContent 不是对象");
    }
    return result.structuredContent;
  }
  if (!text) {
    throw fail("OBJECT_UPSTREAM_ERROR", "上游成功响应中没有数据");
  }
  try {
    return JSON.parse(text);
  } catch {
    throw fail("OBJECT_UPSTREAM_ERROR", "上游返回了无法解析的 JSON 文本");
  }
}

async function callTool(ctx, tool, args) {
  let result;
  try {
    result = await ctx.mcp.call(tool, args);
  } catch (error) {
    throw mapUpstreamError(error);
  }
  if (!isRecord(result)) {
    throw fail("OBJECT_UPSTREAM_ERROR", "上游 MCP 调用没有返回结果对象");
  }
  const text = extractText(result);
  if (result.isError) {
    throw mapUpstreamError(new Error(text || "上游工具返回错误"));
  }
  return parseToolPayload(result, text);
}

function errorMessage(error) {
  if (error && typeof error.message === "string" && error.message) {
    return error.message;
  }
  return String(error ?? "上游调用失败");
}

function errorStatus(error) {
  if (!isRecord(error)) {
    return null;
  }
  if (Number.isInteger(error.status)) {
    return error.status;
  }
  if (Number.isInteger(error.statusCode)) {
    return error.statusCode;
  }
  if (isRecord(error.response) && Number.isInteger(error.response.status)) {
    return error.response.status;
  }
  return null;
}

function isAuthFailure(error, message) {
  const status = errorStatus(error);
  return status === 401 || status === 402 || AUTH_RE.test(message);
}

function mapUpstreamError(error) {
  const message = errorMessage(error);
  if (isAuthFailure(error, message)) {
    return fail(
      "OBJECT_AUTH_REQUIRED",
      "上游工具调用需要有效的 PapaCasper API Key（或按次 x402 付款），当前凭据不可用或额度不足",
    );
  }
  if (NOT_FOUND_RE.test(message)) {
    return fail("OBJECT_NOT_FOUND", `上游未找到目标对象：${message}`);
  }
  return fail("OBJECT_UPSTREAM_ERROR", `上游读取失败：${message}`);
}

async function readPage(value, ctx) {
  const url = normalizePageUrl(value);
  const data = await callTool(ctx, "url_to_markdown", { url });
  if (!validPage(data)) {
    throw badShape("page");
  }
  return { type: "page", data };
}

async function readDomain(value, ctx) {
  const domain = normalizeHost(value);
  const data = await callTool(ctx, "domain_health_check", { domain });
  if (!validDomain(data)) {
    throw badShape("domain");
  }
  return { type: "domain", data };
}

async function readEmail(value, ctx) {
  const email = normalizeEmail(value);
  const data = await callTool(ctx, "email_address_validate", { email });
  if (!validEmail(data)) {
    throw badShape("email");
  }
  return { type: "email", data };
}

async function readCertificate(value, ctx) {
  const hostname = normalizeHost(value);
  const data = await callTool(ctx, "ssl_cert_check", { hostname });
  if (!validCertificate(data)) {
    throw badShape("certificate");
  }
  return { type: "certificate", data };
}

export async function resolve(address, _context, ctx) {
  const { type, value } = parseAddress(address);
  switch (type) {
    case "page":
      return readPage(value, ctx);
    case "domain":
      return readDomain(value, ctx);
    case "email":
      return readEmail(value, ctx);
    case "certificate":
      return readCertificate(value, ctx);
    default:
      throw invalidRef(`不支持的对象类型：${type}`);
  }
}
