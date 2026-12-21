const ADAPTER = 'quoteplum-295a2d4d';
const AUTH_RE = /(unauthor|forbidden|api[\s_-]*key|auth|401|403|credential|pro or agency)/i;
const PRICE_IDS = new Set(['free', 'pro', 'agency']);

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  throw error;
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function textOf(result) {
  if (!result || !Array.isArray(result.content)) return '';
  return result.content
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
}

function extract(result, tool) {
  if (!result) fail('UPSTREAM_ERROR', `${tool} 未返回结果`);
  if (result.isError) {
    const message = textOf(result) || `${tool} 调用失败`;
    fail(AUTH_RE.test(message) ? 'OBJECT_AUTH_REQUIRED' : 'UPSTREAM_ERROR', message);
  }
  if (result.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }
  const text = textOf(result);
  if (!text) fail('UPSTREAM_INVALID_RESPONSE', `${tool} 未返回可解析内容`);
  try {
    return JSON.parse(text);
  } catch {
    fail('UPSTREAM_INVALID_RESPONSE', `${tool} 返回的不是 JSON`);
  }
}

async function invoke(tool, args, ctx) {
  const result = await ctx.mcp.call(tool, args);
  return extract(result, tool);
}

function pick(data, keys) {
  if (!isObject(data)) return data;
  for (const key of keys) {
    if (data[key] !== undefined && data[key] !== null) return data[key];
  }
  return data;
}

function agencyLinks(agency) {
  const plan = typeof agency.plan === 'string' ? agency.plan.toLowerCase() : '';
  if (!PRICE_IDS.has(plan)) return {};
  return {
    plan: {
      ref: `${ADAPTER}@price=${plan}`,
      text: `${agency.plan} 套餐价格`
    }
  };
}

async function resolveAgency(id, ctx) {
  const args = id === 'me' ? {} : { agency_id: id };
  const data = await invoke('get_agency', args, ctx);
  const agency = pick(data, ['agency']);
  if (!isObject(agency)) {
    fail('UPSTREAM_INVALID_RESPONSE', 'get_agency 返回的机构数据不是对象');
  }
  const output = { type: 'agency', data: agency };
  const links = agencyLinks(agency);
  if (Object.keys(links).length > 0) output.links = links;
  return output;
}

function priceMatches(item, id) {
  if (!isObject(item)) return false;
  return ['id', 'plan', 'code', 'name', 'slug']
    .some((key) => typeof item[key] === 'string' && item[key].toLowerCase() === id);
}

function selectPrice(data, id) {
  const list = Array.isArray(data) ? data : [data?.prices, data?.plans, data?.items]
    .find((candidate) => Array.isArray(candidate));
  if (!list) return pick(data, ['price', 'plan']);
  const found = list.find((item) => priceMatches(item, id));
  if (!found) fail('OBJECT_NOT_FOUND', `未找到价格计划：${id}`);
  return found;
}

async function resolvePrice(id, ctx) {
  const data = await invoke('get_price', { plan: id }, ctx);
  const price = selectPrice(data, id);
  if (!isObject(price)) {
    fail('UPSTREAM_INVALID_RESPONSE', 'get_price 返回的价格数据不是对象');
  }
  return { type: 'price', data: price };
}

export async function resolve(address, options, ctx) {
  const agency = /^agency=(me|[A-Za-z0-9._-]+)$/i.exec(address);
  if (agency) return resolveAgency(agency[1].toLowerCase(), ctx);

  const price = /^price=([a-z]+)$/i.exec(address);
  if (price && PRICE_IDS.has(price[1].toLowerCase())) {
    return resolvePrice(price[1].toLowerCase(), ctx);
  }

  fail('OBJECT_INVALID_REF', `未知的 Quoteplum 地址：${address}`);
}
