const ADAPTER_START = 'price?';
const SHIPMENT_START = 'shipment=';

const PRICE_FIELDS = {
  weight_kg: { kind: 'number', min: 0.1, max: 2000 },
  product: { kind: 'text' },
  carton_length_cm: { kind: 'number', positive: true },
  carton_width_cm: { kind: 'number', positive: true },
  carton_height_cm: { kind: 'number', positive: true },
  carton_count: { kind: 'number', positive: true, integer: true },
  total_cbm: { kind: 'number', positive: true }
};

function invalid(message) {
  throw Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function numberField(name, raw, spec) {
  const value = Number(raw);
  const inRange = Number.isFinite(value)
    && (spec.min === undefined || value >= spec.min)
    && (spec.max === undefined || value <= spec.max)
    && (!spec.positive || value > 0)
    && (!spec.integer || Number.isInteger(value));
  if (raw.trim() === '' || !inRange) invalid(`${name} 参数无效`);
  return value;
}

function textField(name, raw) {
  const value = raw.trim();
  if (!value) invalid(`${name} 参数无效`);
  return value;
}

function readPriceField(name, raw) {
  const spec = PRICE_FIELDS[name];
  if (!spec) invalid(`不支持的参数: ${name}`);
  return spec.kind === 'number' ? numberField(name, raw, spec) : textField(name, raw);
}

function parsePrice(query) {
  const params = new URLSearchParams(query);
  if ([...params.keys()].length === 0) invalid('价格地址缺少参数');
  const args = {};
  for (const [name, raw] of params) {
    if (Object.hasOwn(args, name)) invalid(`重复参数: ${name}`);
    args[name] = readPriceField(name, raw);
  }
  if (args.weight_kg === undefined) invalid('价格地址缺少 weight_kg');
  return args;
}

function shipmentToken(raw) {
  let value = raw.trim();
  if (/^https?:\/\//i.test(value)) {
    let url;
    try {
      url = new URL(value);
    } catch {
      invalid('追踪链接格式无效');
    }
    if (url.protocol !== 'https:' || url.hostname !== 'plainfreight.com' || !url.pathname.startsWith('/track/')) {
      invalid('追踪链接必须为 https://plainfreight.com/track/...');
    }
    value = url.pathname.slice('/track/'.length).replace(/\/+$/, '');
    try {
      value = decodeURIComponent(value);
    } catch {
      invalid('追踪令牌编码无效');
    }
  }
  if (!/^[^\s/?#]+$/.test(value)) invalid('追踪令牌格式无效');
  return value;
}

async function callUpstream(ctx, tool, args) {
  const result = await ctx.mcp.call(tool, args);
  if (!result || typeof result !== 'object') throw new Error('上游无响应');
  return result;
}

function unwrap(result) {
  const structured = result.structuredContent;
  if (structured && typeof structured === 'object' && !Array.isArray(structured)) return structured;

  const text = Array.isArray(result.content)
    ? result.content.find((part) => part && part.type === 'text')?.text
    : undefined;
  if (typeof text === 'string' && text.trim()) {
    try {
      const parsed = JSON.parse(text);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
    } catch {
      return { text };
    }
  }
  throw new Error('上游返回为空或无法解析');
}

function isWithheld(data) {
  return data.needs_review === true
    || data.status === 'needs_review'
    || data.review_required === true;
}

async function resolvePrice(query, ctx) {
  const args = parsePrice(query);
  const result = await callUpstream(ctx, 'plain_freight_estimate_price', args);
  if (result.isError) throw new Error('上游价格估算失败');
  const data = unwrap(result);
  if (isWithheld(data)) {
    throw Object.assign(new Error('该货物需要人工审核，上游未给出价格'), { code: 'OBJECT_UNAVAILABLE' });
  }
  return { type: 'price', data };
}

async function resolveShipment(raw, ctx) {
  const token = shipmentToken(raw);
  const result = await callUpstream(ctx, 'plain_freight_track_shipment', { tracking_link: token });
  if (result.isError) {
    throw Object.assign(new Error('货件不存在或追踪令牌无效'), { code: 'OBJECT_NOT_FOUND' });
  }
  return { type: 'shipment', data: unwrap(result) };
}

export async function resolve(address, _options, ctx) {
  if (typeof address !== 'string') invalid('未知地址');
  if (address.startsWith(ADAPTER_START)) return resolvePrice(address.slice(ADAPTER_START.length), ctx);
  if (address.startsWith(SHIPMENT_START)) return resolveShipment(address.slice(SHIPMENT_START.length), ctx);
  throw invalid('未知地址');
}
