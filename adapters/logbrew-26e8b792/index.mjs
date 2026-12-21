const AUTH_RE = /unauthor|forbidden|permission_denied|401|invalid[_ -]?token|auth/i;

const TARGETS = {
  'issue=latest': { type: 'issue', tool: 'issues_list', first: true },
  'log=latest': { type: 'log', tool: 'logs_list', first: true },
  'product=overview': { type: 'product', tool: 'analytics_overview', first: false }
};

function invalidRef() {
  return Object.assign(new Error('未知地址'), { code: 'OBJECT_INVALID_REF' });
}

function notFound() {
  return Object.assign(new Error('上游结果为空'), { code: 'OBJECT_NOT_FOUND' });
}

function responseText(r) {
  if (!Array.isArray(r?.content)) return '';
  const part = r.content.find((item) => item && typeof item.text === 'string');
  return part ? part.text : '';
}

function decodeResult(r) {
  if (r?.structuredContent != null) return r.structuredContent;
  const text = responseText(r);
  if (!text) {
    throw Object.assign(new Error('上游未返回可解析数据'), { code: 'OBJECT_INVALID_RESPONSE' });
  }
  try {
    return JSON.parse(text);
  } catch {
    throw Object.assign(new Error('上游未返回 JSON 数据'), { code: 'OBJECT_INVALID_RESPONSE' });
  }
}

function toolFailure(r) {
  const detail = responseText(r) || 'tool_error';
  const code = AUTH_RE.test(detail) ? 'OBJECT_AUTH_REQUIRED' : 'OBJECT_UNAVAILABLE';
  return Object.assign(new Error('上游读取失败'), { code });
}

function callFailure(err) {
  const detail = String(err?.message || '');
  const code = AUTH_RE.test(detail) ? 'OBJECT_AUTH_REQUIRED' : 'OBJECT_UNAVAILABLE';
  return Object.assign(new Error('上游不可用'), { code });
}

async function callTool(tool, ctx) {
  let result;
  try {
    result = await ctx.mcp.call(tool, {});
  } catch (err) {
    throw callFailure(err);
  }
  if (result?.isError) throw toolFailure(result);
  return decodeResult(result);
}

function firstRecord(data) {
  if (Array.isArray(data)) return data[0];
  if (!data || typeof data !== 'object') return undefined;
  for (const key of ['items', 'issues', 'logs', 'results', 'records', 'data']) {
    if (Array.isArray(data[key])) return data[key][0];
  }
  return undefined;
}

export async function resolve(address, _options, ctx) {
  const target = Object.prototype.hasOwnProperty.call(TARGETS, address) ? TARGETS[address] : null;
  if (!target) throw invalidRef();

  const data = await callTool(target.tool, ctx);
  if (!target.first) {
    if (data == null || typeof data !== 'object') {
      throw Object.assign(new Error('上游返回格式无效'), { code: 'OBJECT_INVALID_RESPONSE' });
    }
    return { type: target.type, data };
  }

  const record = firstRecord(data);
  if (record === undefined || record === null) throw notFound();
  return { type: target.type, data: record };
}
