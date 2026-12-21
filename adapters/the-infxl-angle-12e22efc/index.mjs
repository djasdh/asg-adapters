const NAMESPACE = 'the-infxl-angle-12e22efc';
const DOMAIN_RE = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const BRIEF_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/;
const LIST_KEYS = ['briefs', 'items', 'results'];
const AUTH_RE = /401|403|unauthori[sz]ed|forbidden|api.?key|oauth|sign.?in|authentication|not authenticated/i;
const NOT_FOUND_RE = /404|not found|unknown brief|no such/i;

function invalid(message = '未知地址') {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function readFailed(message) {
  return Object.assign(new Error(message), { code: 'OBJECT_READ_FAILED' });
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function asObject(value) {
  if (isObject(value)) return value;
  if (typeof value === 'string') return { content: value };
  return { content: JSON.stringify(value) };
}

function attachField(data, key, value) {
  if (data[key] !== undefined) return data;
  return { ...data, [key]: value };
}

function responseText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  return content
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n');
}

function errorText(result) {
  const text = responseText(result);
  if (text) return text.slice(0, 500);
  const structured = result?.structuredContent;
  return isObject(structured) ? JSON.stringify(structured).slice(0, 500) : '上游返回错误';
}

function upstreamError(result) {
  const detail = errorText(result);
  if (AUTH_RE.test(detail)) {
    return Object.assign(new Error(`读取上游失败（需要有效凭据）：${detail}`), {
      code: 'OBJECT_AUTH_REQUIRED'
    });
  }
  if (NOT_FOUND_RE.test(detail)) {
    return Object.assign(new Error(`读取上游失败（对象不存在）：${detail}`), {
      code: 'OBJECT_NOT_FOUND'
    });
  }
  return readFailed(`读取上游失败：${detail}`);
}

function decode(result) {
  if (result && result.isError) throw upstreamError(result);
  if (result && result.structuredContent != null) return result.structuredContent;
  const text = responseText(result);
  if (!text) throw readFailed('上游未返回内容');
  try {
    return JSON.parse(text);
  } catch {
    return { content: text };
  }
}

async function invoke(ctx, tool, args) {
  const result = await ctx.mcp.call(tool, args);
  return decode(result);
}

function listRows(payload) {
  if (Array.isArray(payload)) return payload;
  if (!isObject(payload)) throw readFailed('上游简报列表格式无法识别');
  for (const key of LIST_KEYS) {
    if (Array.isArray(payload[key])) return payload[key];
  }
  throw readFailed('上游简报列表格式无法识别');
}

function briefRecord(item) {
  if (!isObject(item)) return null;
  const id = item.brief_id ?? item.id;
  if (typeof id !== 'string' || !BRIEF_ID_RE.test(id)) return null;
  const label = [item.title, item.company, item.domain, item.name].find(
    (value) => typeof value === 'string' && value.trim()
  );
  return {
    ref: `${NAMESPACE}@brief=${id}`,
    text: label ?? `简报 ${id}`
  };
}

function toCollection(payload) {
  const rows = listRows(payload);
  const items = rows.map(briefRecord).filter(Boolean);
  if (rows.length > 0 && items.length === 0) {
    throw readFailed('上游简报列表未包含可识别的 brief_id');
  }
  return { items };
}

function requireExact(actual, expected, message) {
  if (actual !== expected) throw invalid(message);
}

const HANDLERS = Object.assign(Object.create(null), {
  'sample-brief': async (value, ctx) => {
    requireExact(value, 'sample', '示例简报地址应为 sample-brief=sample');
    const data = asObject(await invoke(ctx, 'get_sample_brief', {}));
    return { type: 'sample-brief', data };
  },

  account: async (value, ctx) => {
    requireExact(value, 'self', '账户地址应为 account=self');
    const data = asObject(await invoke(ctx, 'get_account', {}));
    return { type: 'account', data };
  },

  briefs: async (value, ctx) => {
    requireExact(value, 'account', '简报列表地址应为 briefs=account');
    const payload = await invoke(ctx, 'list_briefs', {});
    return { type: 'collection', data: toCollection(payload) };
  },

  company: async (value, ctx) => {
    const domain = value.toLowerCase();
    if (!DOMAIN_RE.test(domain)) throw invalid('公司地址应为 company=<域名>');
    const raw = await invoke(ctx, 'check_company', { domain });
    return {
      type: 'company',
      data: attachField(asObject(raw), 'domain', domain)
    };
  },

  brief: async (value, ctx) => {
    if (!BRIEF_ID_RE.test(value)) throw invalid('brief 地址应为 brief=<brief_id>');
    const raw = await invoke(ctx, 'get_brief', { brief_id: value });
    return {
      type: 'brief',
      data: attachField(asObject(raw), 'brief_id', value)
    };
  }
});

function parseAddress(address) {
  if (typeof address !== 'string') throw invalid();
  const separator = address.indexOf('=');
  if (separator < 1) throw invalid();
  return {
    key: address.slice(0, separator),
    value: address.slice(separator + 1)
  };
}

export async function resolve(address, _options, ctx) {
  const { key, value } = parseAddress(address);
  const handler = HANDLERS[key];
  if (typeof handler !== 'function') throw invalid();
  return handler(value, ctx);
}
