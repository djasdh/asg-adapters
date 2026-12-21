const RISK_COVERAGES = new Set([
  'general_liability',
  'workers_comp',
  'bop',
  'property',
  'cyber',
  'professional_liability',
  'commercial_auto',
  'umbrella',
  'management_liability',
  'executive_liability',
  'employment_practices',
  'fiduciary_liability',
  'crime'
]);

const POLICY_STATUSES = new Set(['active', 'expired', 'all']);

function invalidRef(message) {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function authRequired() {
  return Object.assign(new Error('读取该对象需要配置 DELEGANCE_API_KEY'), { code: 'OBJECT_AUTH_REQUIRED' });
}

function parseAddress(address) {
  const match = /^([a-z][a-z0-9-]*)\?(.*)$/.exec(String(address ?? ''));
  if (!match) throw invalidRef('未知地址，需要 <type>?<query> 格式');
  return { type: match[1], params: new URLSearchParams(match[2]) };
}

function param(params, name) {
  const value = params.get(name);
  return value === null ? '' : value.trim();
}

function requireText(params, name) {
  const value = param(params, name);
  if (!value) throw invalidRef(`缺少参数 ${name}`);
  return value;
}

function parseState(params) {
  const state = requireText(params, 'state').toUpperCase();
  if (!/^[A-Z]{2}$/.test(state)) throw invalidRef('state 必须是两字母美国州代码');
  return state;
}

function addOptionalText(params, name, out, target = name) {
  const value = param(params, name);
  if (value) out[target] = value;
}

function addOptionalNumber(params, name, out, integer = false) {
  const raw = param(params, name);
  if (!raw) return;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0 || (integer && !Number.isInteger(value))) {
    throw invalidRef(`${name} 必须是非负${integer ? '整数' : '数字'}`);
  }
  out[name] = value;
}

function addNaics(params, from, out, to) {
  const value = param(params, from);
  if (!value) return;
  if (!/^\d{6}$/.test(value)) throw invalidRef(`${from} 必须是六位 NAICS 代码`);
  out[to] = value;
}

function parseRisk(params) {
  const coverages = params.getAll('coverages')
    .flatMap((value) => value.split(','))
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean);
  const unique = [...new Set(coverages)];
  if (!unique.length) throw invalidRef('缺少参数 coverages');
  const invalid = unique.find((value) => !RISK_COVERAGES.has(value));
  if (invalid) throw invalidRef(`不支持的险种 ${invalid}`);
  const out = { coverages: unique, state: parseState(params) };
  addOptionalText(params, 'description', out);
  addNaics(params, 'naics_code', out, 'naics_code');
  addOptionalNumber(params, 'annual_revenue', out);
  return out;
}

function parseCapability(params) {
  const state = parseState(params);
  const coverage = requireText(params, 'coverage').toLowerCase();
  if (!/^[a-z][a-z0-9_]{0,39}$/.test(coverage)) throw invalidRef('coverage 格式无效');
  const out = { state, coverage };
  addNaics(params, 'naics', out, 'naics');
  addOptionalText(params, 'size', out);
  if (out.size && out.size !== 'small' && out.size !== 'mid') throw invalidRef('size 只能是 small 或 mid');
  addOptionalNumber(params, 'employees', out, true);
  addOptionalNumber(params, 'revenue', out);
  return out;
}

function parsePolicyStatus(params) {
  const status = param(params, 'status') || 'active';
  if (!POLICY_STATUSES.has(status)) throw invalidRef('status 只能是 active、expired 或 all');
  return status;
}

function parseTextContent(result) {
  if (!Array.isArray(result?.content)) return '';
  const item = result.content.find((part) => part && part.type === 'text' && typeof part.text === 'string');
  return item ? item.text : '';
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function upstreamError(result) {
  const text = parseTextContent(result);
  const parsed = parseJson(text);
  const body = parsed && typeof parsed === 'object' ? parsed : null;
  const error = body?.error && typeof body.error === 'object' ? body.error : body;
  return {
    code: typeof error?.code === 'string' ? error.code : undefined,
    message: typeof error?.message === 'string' ? error.message : (text || '未知错误')
  };
}

function parseResult(result) {
  if (result.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }
  const text = parseTextContent(result);
  if (!text) throw new Error('上游响应缺少内容');
  const parsed = parseJson(text);
  if (parsed === null) throw new Error('上游响应不是合法 JSON');
  return parsed;
}

async function callTool(ctx, tool, args) {
  let result;
  try {
    result = await ctx.mcp.call(tool, args);
  } catch (error) {
    throw new Error(`上游调用失败：${error instanceof Error ? error.message : String(error)}`);
  }
  if (!result) throw new Error('上游未返回结果');
  if (result.isError) {
    const error = upstreamError(result);
    if (error.code === 'api_key_required') throw authRequired();
    throw new Error(`上游读取失败：${error.message}`);
  }
  return parseResult(result);
}

function asObject(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`上游 ${label} 响应不是对象`);
  }
  return value;
}

function normalizePolicyBook(raw, status) {
  const policies = Array.isArray(raw)
    ? raw
    : (raw && Array.isArray(raw.policies) ? raw.policies : null);
  if (!policies) throw new Error('上游 list_policies 响应缺少 policies 数组');
  if (Array.isArray(raw)) return { status, count: policies.length, policies };
  return { ...raw, status, count: policies.length, policies };
}

export async function resolve(address, _options, ctx) {
  const { type, params } = parseAddress(address);

  if (type === 'price') {
    const data = await callTool(ctx, 'indicative_quote', parseRisk(params));
    return { type, data: asObject(data, 'indicative_quote') };
  }

  if (type === 'appetite') {
    const data = await callTool(ctx, 'check_appetite', parseRisk(params));
    return { type, data: asObject(data, 'check_appetite') };
  }

  if (type === 'capability') {
    const data = await callTool(ctx, 'check_capability', parseCapability(params));
    return { type, data: asObject(data, 'check_capability') };
  }

  if (type === 'policy-book') {
    const status = parsePolicyStatus(params);
    const raw = await callTool(ctx, 'list_policies', { status });
    return { type, data: normalizePolicyBook(raw, status) };
  }

  throw invalidRef(`未知对象类型 ${type}`);
}
