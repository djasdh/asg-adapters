const ADAPTER = 'locl-hva-skjer-i-norske-byer-5560d395';
const WHEN_VALUES = new Set(['now', 'today', 'tonight', 'tomorrow', 'weekend', 'week']);
const TRUE_VALUES = new Set(['1', 'true']);
const FALSE_VALUES = new Set(['0', 'false']);

function adapterError(code, message) {
  return Object.assign(new Error(message), { code });
}

function invalid(message) {
  return adapterError('OBJECT_INVALID_REF', message);
}

function parseParams(query) {
  const params = new URLSearchParams(query);
  if ([...params.keys()].length === 0) throw invalid('缺少查询参数');
  return params;
}

function only(params, allowed) {
  for (const key of params.keys()) {
    if (!allowed.includes(key)) throw invalid(`不支持的参数 ${key}`);
  }
}

function rawParam(params, key, required = false) {
  const values = params.getAll(key);
  if (values.length > 1) throw invalid(`参数 ${key} 不能重复`);
  const value = values[0];
  if (value === undefined || value === '') {
    if (required) throw invalid(`缺少参数 ${key}`);
    return undefined;
  }
  return value;
}

function textParam(params, key, options = {}) {
  const value = rawParam(params, key, options.required);
  if (value === undefined) return undefined;
  if (value.length > (options.max ?? 200)) throw invalid(`参数 ${key} 过长`);
  return value;
}

function enumParam(params, key, allowed) {
  const value = rawParam(params, key);
  if (value === undefined) return undefined;
  if (!allowed.has(value)) throw invalid(`参数 ${key} 取值不在文档范围内`);
  return value;
}

function intParam(params, key, options = {}) {
  const text = rawParam(params, key, options.required);
  if (text === undefined) return undefined;
  if (!/^\d+$/.test(text)) throw invalid(`参数 ${key} 必须是正整数`);
  const value = Number(text);
  const min = options.min ?? 1;
  const max = options.max ?? Number.MAX_SAFE_INTEGER;
  if (value < min || value > max) throw invalid(`参数 ${key} 超出范围`);
  return value;
}

function numberParam(params, key, min, max) {
  const text = rawParam(params, key);
  if (text === undefined) return undefined;
  const value = Number(text);
  if (!Number.isFinite(value)) throw invalid(`参数 ${key} 必须是数字`);
  if (value < min || value > max) throw invalid(`参数 ${key} 超出范围`);
  return value;
}

function boolParam(params, key) {
  const value = rawParam(params, key);
  if (value === undefined) return undefined;
  if (TRUE_VALUES.has(value)) return true;
  if (FALSE_VALUES.has(value)) return false;
  throw invalid(`参数 ${key} 只能是 1、0、true 或 false`);
}

function parseEvent(query) {
  const params = parseParams(query);
  only(params, ['city', 'when', 'category', 'free_only', 'limit']);
  const args = { city: textParam(params, 'city', { required: true, max: 100 }) };
  const when = enumParam(params, 'when', WHEN_VALUES);
  if (when !== undefined) args.when = when;
  const category = textParam(params, 'category', { max: 100 });
  if (category !== undefined) args.category = category;
  const freeOnly = boolParam(params, 'free_only');
  if (freeOnly !== undefined) args.free_only = freeOnly;
  const limit = intParam(params, 'limit', { min: 1, max: 50 });
  if (limit !== undefined) args.limit = limit;
  return args;
}

function parsePlace(query) {
  const params = parseParams(query);
  only(params, ['city', 'lat', 'lng', 'category', 'limit']);
  const args = { city: textParam(params, 'city', { required: true, max: 100 }) };
  const lat = numberParam(params, 'lat', -90, 90);
  const lng = numberParam(params, 'lng', -180, 180);
  if ((lat === undefined) !== (lng === undefined)) throw invalid('lat 与 lng 必须同时提供');
  if (lat !== undefined) {
    args.lat = lat;
    args.lng = lng;
  }
  const category = textParam(params, 'category', { max: 100 });
  if (category !== undefined) args.category = category;
  const limit = intParam(params, 'limit');
  if (limit !== undefined) args.limit = limit;
  return args;
}

function parseVenue(query) {
  const params = parseParams(query);
  only(params, ['city', 'type', 'query', 'guests', 'limit']);
  const args = { city: textParam(params, 'city', { required: true, max: 100 }) };
  const type = textParam(params, 'type', { max: 100 });
  if (type !== undefined) args.type = type;
  const keyword = textParam(params, 'query', { max: 200 });
  if (keyword !== undefined) args.query = keyword;
  const guests = intParam(params, 'guests');
  if (guests !== undefined) args.guests = guests;
  const limit = intParam(params, 'limit');
  if (limit !== undefined) args.limit = limit;
  return args;
}

function textOf(result) {
  const content = result?.content;
  if (!Array.isArray(content)) return undefined;
  return content.find((part) => part?.type === 'text' && typeof part.text === 'string')?.text;
}

function errorText(result) {
  const text = textOf(result);
  return text ? `Locl 返回工具错误：${text.slice(0, 200)}` : 'Locl 返回工具错误';
}

function readData(result) {
  if (result?.isError) throw adapterError('UPSTREAM_ERROR', errorText(result));
  let data = result?.structuredContent;
  if (data === undefined) {
    const text = textOf(result);
    if (typeof text !== 'string') throw adapterError('UPSTREAM_ERROR', 'Locl 未返回结构化数据或可解析文本');
    try {
      data = JSON.parse(text);
    } catch {
      throw adapterError('UPSTREAM_ERROR', 'Locl 返回的文本不是 JSON');
    }
  }
  if (data === null || typeof data !== 'object' || Array.isArray(data)) {
    throw adapterError('UPSTREAM_ERROR', 'Locl 返回的数据不是对象');
  }
  return data;
}

const SPECS = {
  event: { tool: 'whats_on', parse: parseEvent },
  place: { tool: 'open_now', parse: parsePlace },
  venue: { tool: 'search_venues', parse: parseVenue },
};

export async function resolve(address, { signal } = {}, ctx) {
  const match = /^(event|place|venue)\?(.+)$/.exec(address);
  if (!match) throw invalid('地址应为 event?...、place?... 或 venue?...');
  const type = match[1];
  const spec = SPECS[type];
  const args = spec.parse(match[2]);
  const result = await ctx.mcp.call(spec.tool, args, { signal });
  return { type, data: readData(result) };
}
