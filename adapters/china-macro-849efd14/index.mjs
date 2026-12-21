const INDICATORS = new Set([
  'cpi',
  'ppi',
  'pmi',
  'gdp',
  'industrial_production',
  'retail_sales',
  'fixed_asset_investment',
  'money_supply',
  'trade'
]);

const RATE_SERIES = new Set(['shibor', 'yield_curve']);

function invalidRef() {
  return Object.assign(new Error('未知或无效的地址'), { code: 'OBJECT_INVALID_REF' });
}

function decodePart(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    throw invalidRef();
  }
}

function parseAddress(address, type) {
  const prefix = `${type}=`;
  if (typeof address !== 'string' || !address.startsWith(prefix)) throw invalidRef();
  const parts = address.slice(prefix.length).split('&');
  const head = decodePart(parts[0] || '');
  const params = Object.create(null);
  for (const part of parts.slice(1)) {
    const index = part.indexOf('=');
    if (index <= 0) throw invalidRef();
    const key = decodePart(part.slice(0, index));
    if (key in params) throw invalidRef();
    params[key] = decodePart(part.slice(index + 1));
  }
  return { head, params };
}

function onlyParams(params, allowed) {
  for (const key of Object.keys(params)) {
    if (!allowed.includes(key)) throw invalidRef();
  }
}

function positiveInt(value, min, max) {
  if (typeof value !== 'string' || !/^\d+$/.test(value)) throw invalidRef();
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < min || number > max) throw invalidRef();
  return number;
}

function readOptionalInt(params, key, min, max) {
  if (!(key in params)) return undefined;
  return positiveInt(params[key], min, max);
}

function isTextBlock(block) {
  return Boolean(block) && block.type === 'text' && typeof block.text === 'string';
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('上游返回不是有效的 JSON');
  }
}

function unpack(result) {
  if (!result) throw new Error('上游没有返回结果');
  if (result.isError) throw new Error('上游工具返回错误');
  if (result.structuredContent != null) return result.structuredContent;
  const block = Array.isArray(result.content) ? result.content.find(isTextBlock) : null;
  if (!block) throw new Error('上游返回中没有可解析的数据');
  return parseJson(block.text);
}

async function callTool(ctx, source, args) {
  const result = await ctx.mcp.call(source, args);
  return unpack(result);
}

function assertPayload(data) {
  if (!data || typeof data !== 'object') throw new Error('上游返回的数据格式无效');
  const empty = Array.isArray(data) ? data.length === 0 : Object.keys(data).length === 0;
  if (empty) throw new Error('上游返回的数据为空');
  return data;
}

async function resolveLpr(address, ctx) {
  const { head, params } = parseAddress(address, 'lpr');
  if (head === 'latest') {
    onlyParams(params, []);
    return { type: 'lpr', data: assertPayload(await callTool(ctx, 'china_macro_lpr_latest', {})) };
  }
  if (head !== 'history') throw invalidRef();
  onlyParams(params, ['months']);
  const months = readOptionalInt(params, 'months', 1, 12);
  const args = months === undefined ? {} : { months };
  return { type: 'lpr', data: assertPayload(await callTool(ctx, 'china_macro_lpr', args)) };
}

function requireNbsSource(params) {
  if (params.source !== undefined && params.source !== 'nbs') throw invalidRef();
}

function readRegion(params, args) {
  if (params.region === undefined) return;
  if (args.source !== 'nbs' || !params.region || params.region.length > 100) throw invalidRef();
  args.region = params.region;
}

async function resolveIndicator(address, ctx) {
  const { head, params } = parseAddress(address, 'indicator');
  if (!INDICATORS.has(head)) throw invalidRef();
  onlyParams(params, ['periods', 'source', 'region']);
  const args = { indicator: head };
  const periods = readOptionalInt(params, 'periods', 1, 36);
  if (periods !== undefined) args.periods = periods;
  requireNbsSource(params);
  if (params.source === 'nbs') args.source = 'nbs';
  readRegion(params, args);
  return {
    type: 'indicator',
    data: assertPayload(await callTool(ctx, 'china_macro_indicator', args))
  };
}

function parseHouseHead(head) {
  if (head === 'latest') return {};
  if (head.startsWith('city:')) {
    const city = head.slice(5).trim();
    if (!city) throw invalidRef();
    return { city };
  }
  if (!/^month:\d{4}-(0[1-9]|1[0-2])$/.test(head)) throw invalidRef();
  return { month: head.slice(6) };
}

async function resolveHousePrice(address, ctx) {
  const { head, params } = parseAddress(address, 'house-price');
  onlyParams(params, []);
  const args = parseHouseHead(head);
  return {
    type: 'house-price',
    data: assertPayload(await callTool(ctx, 'china_macro_house_prices', args))
  };
}

async function resolveRate(address, ctx) {
  const { head, params } = parseAddress(address, 'rate');
  if (!RATE_SERIES.has(head)) throw invalidRef();
  const args = { series: head };
  if (head === 'shibor') {
    onlyParams(params, ['days']);
    const days = readOptionalInt(params, 'days', 1, Number.MAX_SAFE_INTEGER);
    if (days !== undefined) args.days = days;
  } else {
    onlyParams(params, ['periods']);
    const periods = readOptionalInt(params, 'periods', 1, 60);
    if (periods !== undefined) args.periods = periods;
  }
  return { type: 'rate', data: assertPayload(await callTool(ctx, 'china_macro_rates', args)) };
}

export async function resolve(address, { signal, version }, ctx) {
  if (typeof address === 'string' && address.startsWith('lpr=')) return resolveLpr(address, ctx);
  if (typeof address === 'string' && address.startsWith('indicator=')) return resolveIndicator(address, ctx);
  if (typeof address === 'string' && address.startsWith('house-price=')) return resolveHousePrice(address, ctx);
  if (typeof address === 'string' && address.startsWith('rate=')) return resolveRate(address, ctx);
  throw invalidRef();
}
