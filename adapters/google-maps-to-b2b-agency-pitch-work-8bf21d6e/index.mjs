const TOOL_NAME = 'generate_b2b_compliance_pitch_lead';
const REF_PATTERN = /^lead=(.+)$/;
const LABEL_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const TEXT_FIELDS = ['businessName', 'website', 'domain', 'phone', 'pitchHook'];
const BOOL_FIELDS = ['gdprConsentV2', 'hasDmarc', 'hasHsts'];
const NUMBER_FIELDS = ['wcagMissingAltCount', 'issueCount', 'agencyOpportunityScore'];

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function extractHost(raw) {
  let value = raw.trim().toLowerCase();
  value = value.replace(/^https?:\/\//, '');
  value = value.split(/[/?#]/)[0];
  value = value.replace(/:\d+$/, '');
  value = value.replace(/^www\./, '');
  return value.replace(/\.$/, '');
}

function isHostname(host) {
  if (host.length === 0 || host.length > 253 || !host.includes('.')) return false;
  return host.split('.').every((label) => LABEL_PATTERN.test(label));
}

function normalizeDomain(raw) {
  if (typeof raw !== 'string') {
    throw fail('OBJECT_INVALID_REF', '地址缺少域名');
  }
  const host = extractHost(raw);
  if (!isHostname(host)) {
    throw fail('OBJECT_INVALID_REF', `无效的域名地址: ${raw}`);
  }
  return host;
}

function parseAddress(address) {
  const match = REF_PATTERN.exec(String(address ?? ''));
  if (!match) {
    throw fail('OBJECT_INVALID_REF', '未知地址，应为 lead=<domain>');
  }
  return normalizeDomain(match[1]);
}

function extractText(result) {
  if (!Array.isArray(result.content)) return '';
  const block = result.content.find((item) => isRecord(item) && item.type === 'text' && typeof item.text === 'string');
  return block ? block.text : '';
}

function upstreamError(result) {
  const detail = extractText(result).slice(0, 300) || '未知错误';
  const authRelated = /unauthor|forbidden|auth|payment|402|401|403|credit/i.test(detail);
  const code = authRelated ? 'OBJECT_AUTH_REQUIRED' : 'OBJECT_UPSTREAM_ERROR';
  return fail(code, `上游调用失败: ${detail}`);
}

function parseJsonObject(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw fail('OBJECT_INVALID_RESPONSE', '上游返回内容不是有效 JSON');
  }
  if (!isRecord(data)) {
    throw fail('OBJECT_INVALID_RESPONSE', '上游返回内容不是对象');
  }
  return data;
}

function decodePayload(result) {
  if (!isRecord(result)) {
    throw fail('OBJECT_INVALID_RESPONSE', '上游返回为空');
  }
  if (result.isError === true) {
    throw upstreamError(result);
  }
  if (isRecord(result.structuredContent)) {
    return result.structuredContent;
  }
  const text = extractText(result);
  if (!text) {
    throw fail('OBJECT_INVALID_RESPONSE', '上游未返回内容');
  }
  return parseJsonObject(text);
}

function checkFieldTypes(data, fields, expectedType) {
  for (const field of fields) {
    if (typeof data[field] !== expectedType) {
      throw fail('OBJECT_INVALID_RESPONSE', `上游响应字段 ${field} 类型无效`);
    }
  }
}

function validateLead(data, expectedDomain) {
  checkFieldTypes(data, TEXT_FIELDS, 'string');
  checkFieldTypes(data, BOOL_FIELDS, 'boolean');
  checkFieldTypes(data, NUMBER_FIELDS, 'number');
  const emailsValid = Array.isArray(data.emails) && data.emails.every((item) => typeof item === 'string');
  if (!emailsValid) {
    throw fail('OBJECT_INVALID_RESPONSE', '上游响应字段 emails 类型无效');
  }
  if (data.domain.toLowerCase() !== expectedDomain) {
    throw fail('OBJECT_NOT_FOUND', '上游返回的域名与请求域名不一致或域名无效');
  }
  return data;
}

export async function resolve(address, _options, ctx) {
  const domain = parseAddress(address);
  const result = await ctx.mcp.call(TOOL_NAME, { website: `https://${domain}` });
  const data = validateLead(decodePayload(result), domain);
  return { type: 'lead', data };
}
