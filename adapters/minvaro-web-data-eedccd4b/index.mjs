const SOURCES = {
  contact: 'minvaro_contact',
  price: 'minvaro_price',
  review: 'minvaro_review',
  dataset: 'minvaro_dataset_items'
};

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function contentText(result) {
  const part = Array.isArray(result?.content)
    ? result.content.find((item) => item && item.type === 'text' && typeof item.text === 'string')
    : null;
  return part ? part.text : '';
}

function decodePayload(result) {
  if (result && result.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }
  const text = contentText(result);
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function asItems(payload) {
  if (Array.isArray(payload)) return payload;
  if (payload && Array.isArray(payload.items)) return payload.items;
  return null;
}

function datasetIdOf(payload) {
  if (!payload || typeof payload !== 'object') return null;
  if (typeof payload.datasetId === 'string') return payload.datasetId;
  if (typeof payload.defaultDatasetId === 'string') return payload.defaultDatasetId;
  if (payload.dataset && typeof payload.dataset.id === 'string') return payload.dataset.id;
  return null;
}

function upstreamError(result) {
  const message = contentText(result) || '上游 MCP 工具返回错误';
  const code = /auth|unauthor|forbidden|token|401|403/i.test(message)
    ? 'OBJECT_AUTH_REQUIRED'
    : 'UPSTREAM_ERROR';
  return fail(code, message.slice(0, 500));
}

async function fetchDataset(datasetId, ctx) {
  const result = await ctx.mcp.call(SOURCES.dataset, { datasetId });
  if (result?.isError) throw upstreamError(result);
  const items = asItems(decodePayload(result));
  if (!items) throw fail('UPSTREAM_INVALID_RESPONSE', '数据集读取未返回行数组');
  return items;
}

async function readItems(source, input, ctx) {
  const result = await ctx.mcp.call(source, input);
  if (result?.isError) throw upstreamError(result);
  const payload = decodePayload(result);
  const direct = asItems(payload);
  if (direct) return direct;
  const datasetId = datasetIdOf(payload);
  if (datasetId) return fetchDataset(datasetId, ctx);
  throw fail('UPSTREAM_INVALID_RESPONSE', '上游响应既不含数据集行也不含数据集 ID');
}

function parseDomain(value) {
  const domain = String(value || '').trim().toLowerCase();
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(domain)) {
    throw fail('OBJECT_INVALID_REF', '域名格式无效');
  }
  return domain;
}

function parseContact(address) {
  const match = /^contact=([^@]+)$/.exec(address);
  if (!match) throw fail('OBJECT_INVALID_REF', '未知的 contact 地址');
  return parseDomain(match[1]);
}

function parseStore(address) {
  const match = /^price=store=([^@]+)$/.exec(address);
  if (!match) throw fail('OBJECT_INVALID_REF', '未知的 price 地址');
  return parseDomain(match[1]);
}

function parseApp(address) {
  const match = /^review=app=(.+)$/.exec(address);
  if (!match) throw fail('OBJECT_INVALID_REF', '未知的 review 地址');
  let value = match[1].trim();
  try {
    value = decodeURIComponent(value);
  } catch {
    throw fail('OBJECT_INVALID_REF', 'review app 参数编码无效');
  }
  if (!value || value.length > 300) throw fail('OBJECT_INVALID_REF', 'review app 参数无效');
  return value;
}

async function resolveContact(address, ctx) {
  const domain = parseContact(address);
  const rows = await readItems(SOURCES.contact, {
    domains: [domain],
    maxPagesPerDomain: 5,
    detectTechStack: true,
    respectRobotsTxt: true
  }, ctx);
  const row = rows.find((item) => item && typeof item === 'object' && !Array.isArray(item));
  if (!row) throw fail('OBJECT_NOT_FOUND', `域名 ${domain} 未找到公开联系信息`);
  return { type: 'contact', data: row };
}

async function resolvePrice(address, ctx) {
  const store = parseStore(address);
  const rows = await readItems(SOURCES.price, {
    stores: [store],
    maxProductsPerStore: 20,
    outputLevel: 'variant'
  }, ctx);
  const prices = rows.filter((item) => item && (item.price != null || item.minPrice != null || item.productTitle));
  if (!prices.length) throw fail('OBJECT_NOT_FOUND', `店铺 ${store} 未返回可读取的商品价格`);
  return { type: 'price', data: { store, prices } };
}

async function resolveReview(address, ctx) {
  const app = parseApp(address);
  const rows = await readItems(SOURCES.review, {
    apps: [app],
    outputReviews: true,
    insightReport: true,
    maxReviewsPerCountry: 100
  }, ctx);
  const reviews = rows.filter((item) => item && (item.reviewId != null || item.type === 'review'));
  const insightReport = rows.find((item) => item && item.type === 'insight-report') || null;
  if (!reviews.length && !insightReport) {
    throw fail('OBJECT_NOT_FOUND', `应用 ${app} 未返回评论或洞察报告`);
  }
  return { type: 'review', data: { app, reviews, insightReport } };
}

export async function resolve(address, _options, ctx) {
  const value = String(address ?? '');
  if (value.startsWith('contact=')) return resolveContact(value, ctx);
  if (value.startsWith('price=')) return resolvePrice(value, ctx);
  if (value.startsWith('review=')) return resolveReview(value, ctx);
  throw fail('OBJECT_INVALID_REF', '未知的对象地址');
}
