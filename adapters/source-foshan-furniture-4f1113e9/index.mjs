function invalid(message) {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function upstream(message) {
  return Object.assign(new Error(message), { code: 'UPSTREAM_ERROR' });
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function textOf(result) {
  const items = Array.isArray(result?.content) ? result.content : [];
  for (const item of items) {
    if (item?.type === 'text' && typeof item.text === 'string' && item.text.trim()) {
      return item.text;
    }
  }
  return '';
}

function parseToolText(result) {
  const text = textOf(result);
  if (!text) throw upstream('上游未返回可解析的结果');
  try {
    const data = JSON.parse(text);
    if (isObject(data)) return data;
  } catch {
    // 统一在下方抛出格式错误。
  }
  throw upstream('上游文本结果不是 JSON 对象');
}

async function callTool(ctx, name, args) {
  const result = await ctx.mcp.call(name, args);
  if (result?.isError) {
    const detail = textOf(result).slice(0, 300);
    throw upstream(detail ? `上游工具返回错误：${detail}` : '上游工具返回错误');
  }
  const data = result?.structuredContent ?? parseToolText(result);
  if (!isObject(data)) throw upstream('上游返回的数据不是对象');
  return data;
}

function optionalString(params, key) {
  const raw = params.get(key);
  if (raw === null || raw.trim() === '') return undefined;
  return raw.trim();
}

function requiredString(params, key) {
  const raw = params.get(key);
  if (raw === null || raw.trim() === '') throw invalid(`缺少参数：${key}`);
  return raw.trim();
}

function badNumber(value, integer) {
  return !Number.isFinite(value) || (integer && !Number.isInteger(value));
}

function readNumber(params, key, { required = false, integer = false } = {}) {
  const raw = params.get(key);
  const missing = raw === null || raw.trim() === '';
  if (missing) {
    if (required) throw invalid(`缺少参数：${key}`);
    return undefined;
  }
  const value = Number(raw);
  if (badNumber(value, integer)) throw invalid(`参数 ${key} 不是有效数字`);
  return value;
}

function addString(params, key, target, targetKey = key) {
  const value = optionalString(params, key);
  if (value !== undefined) target[targetKey] = value;
}

function addNumber(params, key, target, options = {}) {
  const value = readNumber(params, key, options);
  if (value !== undefined) target[key] = value;
}

function addLimit(params, args) {
  const limit = readNumber(params, 'limit', { integer: true });
  if (limit === undefined) return;
  if (limit < 1 || limit > 36) throw invalid('limit 应为 1 到 36 的整数');
  args.limit = limit;
}

function hsArgs(params) {
  const args = { query: requiredString(params, 'query') };
  addString(params, 'category', args);
  addString(params, 'material', args);
  addLimit(params, args);
  return args;
}

function parseVolumes(raw) {
  const values = raw.split(',').map((part) => Number(part.trim()));
  if (values.length === 0 || values.some((value) => !Number.isFinite(value) || value <= 0)) {
    throw invalid('volumes 应为逗号分隔的正数');
  }
  return values;
}

function volumeArgs(params, volumes) {
  if (['length', 'width', 'height'].some((key) => params.has(key))) {
    throw invalid('volumes 与纸箱尺寸不能同时提供');
  }
  return { supplier_volumes_m3: parseVolumes(volumes) };
}

function cartonFrom(params) {
  const carton = {};
  addNumber(params, 'length', carton, { required: true });
  addNumber(params, 'width', carton, { required: true });
  addNumber(params, 'height', carton, { required: true });
  addNumber(params, 'quantity', carton, { integer: true });
  addNumber(params, 'weight', carton);
  return carton;
}

function cbmArgs(params) {
  const volumes = optionalString(params, 'volumes');
  const args = volumes === undefined
    ? { cartons: [cartonFrom(params)] }
    : volumeArgs(params, volumes);
  addString(params, 'unit', args);
  addString(params, 'weight_unit', args);
  addNumber(params, 'air_divisor', args);
  return args;
}

function visaArgs(params) {
  const args = { passport: requiredString(params, 'passport') };
  addNumber(params, 'days', args, { integer: true });
  addString(params, 'purpose', args);
  addString(params, 'arriving_from', args);
  addString(params, 'leaving_to', args);
  addString(params, 'arrival_date', args);
  return args;
}

async function loadHs(params, ctx) {
  return callTool(ctx, 'find_furniture_hs_code', hsArgs(params));
}

async function loadCbm(params, ctx) {
  return callTool(ctx, 'calculate_shipping_cbm', cbmArgs(params));
}

async function loadVisa(params, ctx) {
  return callTool(ctx, 'check_china_visa_free', visaArgs(params));
}

const handlers = new Map([
  ['hs_lookup', loadHs],
  ['cbm_estimate', loadCbm],
  ['visa_entry_check', loadVisa]
]);

export async function resolve(address, _options, ctx) {
  if (typeof address !== 'string') throw invalid('地址必须是字符串');
  const match = /^([a-z_]+)=(.+)$/.exec(address);
  if (!match) throw invalid('地址格式应为 <对象类型>=<参数>');
  const [, type, rawParams] = match;
  const handler = handlers.get(type);
  if (!handler) throw invalid(`未知对象类型：${type}`);
  const data = await handler(new URLSearchParams(rawParams), ctx);
  return { type, data };
}
