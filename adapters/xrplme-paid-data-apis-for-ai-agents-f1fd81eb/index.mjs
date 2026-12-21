const ADAPTER_ID = 'xrplme-paid-data-apis-for-ai-agents-f1fd81eb';
const SLUG = /^[a-z0-9][a-z0-9_-]{0,63}$/;

function fail(code, message) {
  throw Object.assign(new Error(message), { code });
}

function ref(type, value) {
  return `${ADAPTER_ID}@${type}=${value}`;
}

function extract(result) {
  if (result.structuredContent != null) return result.structuredContent;
  const content = Array.isArray(result.content) ? result.content : [];
  const part = content.find((item) => item && item.type === 'text' && typeof item.text === 'string');
  const text = part?.text?.trim();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

function upstreamFailure(result) {
  const content = Array.isArray(result.content) ? result.content : [];
  const text = content
    .map((item) => (item && typeof item.text === 'string' ? item.text : ''))
    .filter(Boolean)
    .join(' ')
    .trim();
  const message = text || '上游调用失败';
  const code = /payment|paid|402|x402|invoice|signature|wallet/i.test(message)
    ? 'OBJECT_AUTH_REQUIRED'
    : /not\s*found|unknown|no\s+data|invalid\s+slug/i.test(message)
      ? 'OBJECT_NOT_FOUND'
      : 'OBJECT_UPSTREAM_ERROR';
  throw Object.assign(new Error(message), { code });
}

async function call(ctx, tool, args) {
  const result = await ctx.mcp.call(tool, args);
  if (result && result.isError) upstreamFailure(result);
  const data = extract(result || {});
  if (data == null) fail('OBJECT_NOT_FOUND', '上游未返回数据');
  return data;
}

function rowsOf(data) {
  if (Array.isArray(data)) return data;
  if (data && typeof data === 'object') {
    for (const key of ['countries', 'items', 'results', 'data']) {
      if (Array.isArray(data[key])) return data[key];
    }
  }
  return null;
}

function rowSlug(row) {
  if (typeof row === 'string') return row;
  if (row && typeof row === 'object' && typeof row.slug === 'string') return row.slug;
  return null;
}

function rowName(row, slug) {
  if (row && typeof row === 'object' && typeof row.name === 'string') {
    const name = row.name.trim();
    if (name) return name;
  }
  return slug;
}

async function country(value, ctx) {
  if (!SLUG.test(value)) fail('OBJECT_INVALID_REF', '国家 slug 不合法');
  const data = await call(ctx, 'xrplme_get_country_status', { slug: value });
  return { type: 'country', data };
}

async function countryList(value, ctx) {
  if (value !== 'all') fail('OBJECT_INVALID_REF', '国家列表仅支持 country_list=all');
  const data = await call(ctx, 'xrplme_list_countries', {});
  const rows = rowsOf(data);
  if (!rows) fail('OBJECT_UPSTREAM_ERROR', '无法识别国家列表');

  const items = [];
  for (const row of rows) {
    const slug = rowSlug(row);
    if (typeof slug !== 'string' || !SLUG.test(slug)) continue;
    items.push({ ref: ref('country', slug), text: rowName(row, slug) });
  }
  if (items.length === 0) fail('OBJECT_UPSTREAM_ERROR', '国家列表为空或缺少 slug');
  return { type: 'country_list', data: { items } };
}

async function pricing(value, ctx) {
  const scoped = value !== 'all';
  if (scoped && !SLUG.test(value)) fail('OBJECT_INVALID_REF', '价格查询范围不合法');
  const data = await call(ctx, 'xrplme_get_pricing', scoped ? { slug: value } : {});
  const result = { type: 'pricing', data };
  if (scoped) {
    result.links = { country: { ref: ref('country', value), text: value } };
  }
  return result;
}

async function weather(value, ctx) {
  if (!SLUG.test(value)) fail('OBJECT_INVALID_REF', '天气查询的国家 slug 不合法');
  const data = await call(ctx, 'xrplme_weather', { slug: value });
  return {
    type: 'weather',
    data,
    links: { country: { ref: ref('country', value), text: value } }
  };
}

async function company(value, ctx) {
  const query = value.trim();
  if (!query || query.length > 200) fail('OBJECT_INVALID_REF', '公司查询词需为 1-200 个字符');
  const data = await call(ctx, 'xrplme_entity_lookup', { query });
  return { type: 'company', data };
}

const HANDLERS = {
  country,
  country_list: countryList,
  pricing,
  weather,
  company
};

export async function resolve(address, { signal, version }, ctx) {
  if (typeof address !== 'string') fail('OBJECT_INVALID_REF', '地址必须是字符串');
  const separator = address.indexOf('=');
  if (separator < 1) fail('OBJECT_INVALID_REF', '地址格式应为 <type>=<value>');

  const type = address.slice(0, separator);
  if (!Object.hasOwn(HANDLERS, type)) fail('OBJECT_INVALID_REF', `未知对象类型: ${type}`);

  let value;
  try {
    value = decodeURIComponent(address.slice(separator + 1));
  } catch {
    fail('OBJECT_INVALID_REF', '地址编码不合法');
  }
  if (!value) fail('OBJECT_INVALID_REF', '地址值不能为空');
  return HANDLERS[type](value, ctx);
}
