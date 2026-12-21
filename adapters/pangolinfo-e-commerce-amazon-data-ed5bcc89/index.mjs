const ADAPTER_ID = 'pangolinfo-e-commerce-amazon-data-ed5bcc89';
const COLLECT_SOURCE = 'pangolinfo_collect_ed5bcc89';
const PRODUCT_SOURCE = 'pangolinfo_amazon_product_ed5bcc89';
const PAGE_SIZE = 20;
const MAX_PAGE = 10;
const ASIN_RE = /^[A-Z0-9]{10}$/;
const DP_RE = /\/dp\/([A-Z0-9]{10})/i;

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function fullRef(suffix) {
  return `${ADAPTER_ID}@${suffix}`;
}

function responseText(result) {
  const blocks = Array.isArray(result?.content) ? result.content : [];
  const block = blocks.find((item) => item?.type === 'text' && typeof item.text === 'string');
  return block ? block.text : '';
}

function classify(message) {
  const text = String(message ?? '').toLowerCase();
  if (/401|403|unauthor|api[ _-]?key|credential|token|auth/.test(text)) return 'OBJECT_AUTH_REQUIRED';
  if (/not[ _-]?found|no[ _-]?result|不存在|未找到/.test(text)) return 'OBJECT_NOT_FOUND';
  return 'OBJECT_UPSTREAM_ERROR';
}

function errorFromText(text) {
  const message = text.replace(/\s+/g, ' ').trim().slice(0, 300);
  return fail(classify(message), message || '上游工具调用失败');
}

function decode(result) {
  if (!result) throw fail('OBJECT_UPSTREAM_ERROR', '上游未返回结果');
  const text = responseText(result);
  if (result.isError) throw errorFromText(text);
  const structured = result.structuredContent;
  if (structured && typeof structured === 'object') return structured;
  if (!text) throw fail('OBJECT_UPSTREAM_ERROR', '上游响应为空');
  try {
    return JSON.parse(text);
  } catch {
    throw fail('OBJECT_UPSTREAM_ERROR', '上游响应不是有效 JSON');
  }
}

function upstreamMessage(data, fallback) {
  return String(data?.message ?? data?.error ?? data?.msg ?? fallback)
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 300);
}

function ensurePayload(data) {
  if (!data || typeof data !== 'object') {
    throw fail('OBJECT_UPSTREAM_ERROR', '上游返回空数据');
  }
  if (data.success === false || data.isError === true) {
    const message = upstreamMessage(data, '上游返回失败状态');
    throw fail(classify(message), message);
  }
  return data;
}

async function call(ctx, source, args) {
  return decode(await ctx.mcp.call(source, args));
}

function parseAsin(kind, address) {
  const prefix = `${kind}=amazon:`;
  if (!address.startsWith(prefix)) {
    throw fail('OBJECT_INVALID_REF', `地址格式应为 ${prefix}<10位ASIN>`);
  }
  const asin = address.slice(prefix.length).toUpperCase();
  if (!ASIN_RE.test(asin)) {
    throw fail('OBJECT_INVALID_REF', 'ASIN 应为 10 位字母或数字');
  }
  return asin;
}

function validPosition(position) {
  return Number.isInteger(position) && position >= 1 && position <= PAGE_SIZE * MAX_PAGE;
}

function decodeQuery(encoded) {
  let query;
  try {
    query = decodeURIComponent(encoded).trim();
  } catch {
    throw fail('OBJECT_INVALID_REF', '关键词编码无效');
  }
  if (!query || query.length > 200) {
    throw fail('OBJECT_INVALID_REF', '关键词不能为空且不超过 200 字符');
  }
  return query;
}

function parseSearchResult(address) {
  const prefix = 'search-result=amazon:';
  if (!address.startsWith(prefix)) {
    throw fail('OBJECT_INVALID_REF', '搜索结果地址格式应为 search-result=amazon:<URL编码关键词>:<排名>');
  }
  const rest = address.slice(prefix.length);
  const split = rest.lastIndexOf(':');
  if (split <= 0) {
    throw fail('OBJECT_INVALID_REF', '缺少关键词或结果排名');
  }
  const position = Number(rest.slice(split + 1));
  if (!validPosition(position)) {
    throw fail('OBJECT_INVALID_REF', `结果排名需为 1-${PAGE_SIZE * MAX_PAGE}`);
  }
  return { query: decodeQuery(rest.slice(0, split)), position };
}

function directAsin(value) {
  if (typeof value !== 'string') return '';
  return ASIN_RE.test(value) ? value.toUpperCase() : '';
}

function urlAsin(value) {
  if (typeof value !== 'string') return '';
  const match = DP_RE.exec(value);
  return match ? match[1].toUpperCase() : '';
}

function asinOf(row) {
  if (!row || typeof row !== 'object' || Array.isArray(row)) return '';
  return directAsin(row.asin ?? row.ASIN) || urlAsin(row.url ?? row.link ?? row.productUrl);
}

function walkRows(value, out, depth = 0) {
  if (depth > 8) return;
  if (Array.isArray(value)) {
    value.forEach((item) => walkRows(item, out, depth + 1));
    return;
  }
  if (!value || typeof value !== 'object') return;
  if (asinOf(value)) {
    out.push(value);
    return;
  }
  Object.values(value).forEach((child) => walkRows(child, out, depth + 1));
}

function collectRows(data) {
  const rows = [];
  walkRows(data, rows);
  return rows;
}

function hasAsin(data, asin) {
  return collectRows(data).some((row) => asinOf(row) === asin);
}

async function searchPage(ctx, query, page) {
  const args = { platform: 'amazon', operation: 'search', query, pageSize: PAGE_SIZE };
  if (page > 1) args.page = page;
  const data = await call(ctx, COLLECT_SOURCE, args);
  return ensurePayload(data);
}

async function resolveProduct(address, ctx) {
  const asin = parseAsin('product', address);
  const data = ensurePayload(await call(ctx, PRODUCT_SOURCE, { asin }));
  if (!hasAsin(data, asin)) {
    throw fail('OBJECT_NOT_FOUND', `未找到 ASIN ${asin} 的商品`);
  }
  return {
    type: 'product',
    data,
    links: {
      reviews: {
        ref: fullRef(`review=amazon:${asin}`),
        text: '查看该商品评论'
      }
    }
  };
}

async function resolveReview(address, ctx) {
  const asin = parseAsin('review', address);
  const data = ensurePayload(
    await call(ctx, COLLECT_SOURCE, {
      platform: 'amazon',
      operation: 'reviews',
      query: asin,
      pageSize: PAGE_SIZE
    })
  );
  return {
    type: 'review',
    data,
    links: {
      product: {
        ref: fullRef(`product=amazon:${asin}`),
        text: '查看该商品详情'
      }
    }
  };
}

async function resolveSearchResult(address, ctx) {
  const { query, position } = parseSearchResult(address);
  const page = Math.floor((position - 1) / PAGE_SIZE) + 1;
  const offset = (position - 1) % PAGE_SIZE;
  const data = await searchPage(ctx, query, page);
  const row = collectRows(data)[offset];
  if (!row) {
    throw fail('OBJECT_NOT_FOUND', `关键词“${query}”第 ${position} 条搜索结果不存在`);
  }
  return {
    type: 'search-result',
    data: row,
    links: {
      product: {
        ref: fullRef(`product=amazon:${asinOf(row)}`),
        text: '查看该商品详情'
      }
    }
  };
}

export async function resolve(address, options, ctx) {
  if (typeof address !== 'string') {
    throw fail('OBJECT_INVALID_REF', '地址必须为字符串');
  }
  if (address.startsWith('product=')) return resolveProduct(address, ctx);
  if (address.startsWith('review=')) return resolveReview(address, ctx);
  if (address.startsWith('search-result=')) return resolveSearchResult(address, ctx);
  throw fail('OBJECT_INVALID_REF', '未知地址类型');
}

function firstTextOf(...values) {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) {
      return value.replace(/\s+/g, ' ').trim().slice(0, 160);
    }
    if (typeof value === 'number') return String(value);
  }
  return '';
}

function describeRow(row, position) {
  const title = firstTextOf(row.title, row.name, row.productTitle) || '未命名商品';
  const price = firstTextOf(row.price, row.priceText, row.currentPrice);
  const rating = firstTextOf(row.rating, row.stars, row.averageRating);
  const parts = [`#${position}`, title];
  if (price) parts.push(`价格 ${price}`);
  if (rating) parts.push(`评分 ${rating}`);
  parts.push(`ASIN ${asinOf(row)}`);
  return parts.join(' | ').replace(/\s+/g, ' ').slice(0, 600);
}

function searchFailure(startedAt, message) {
  return {
    ok: false,
    latencyMs: Date.now() - startedAt,
    error: { kind: 'api', message: String(message).slice(0, 300) }
  };
}

export const engine = {
  id: 'gateway.search:pangolinfo-e-commerce-amazon-data-ed5bcc89',
  group: 'gateway.search',
  name: 'pangolinfo-amazon',
  displayName: 'Pangolinfo 亚马逊商品搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['wireless earbuds', 'mechanical keyboard', 'standing desk']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const startedAt = Date.now();
      const keyword = typeof query === 'string' ? query.trim() : '';
      if (!keyword) return searchFailure(startedAt, '搜索关键词不能为空');
      try {
        const limit = Math.min(Math.max(Number(options?.recallLimit) || 10, 1), PAGE_SIZE);
        const data = await searchPage(ctx, keyword, 1);
        const rows = collectRows(data).slice(0, limit);
        const encoded = encodeURIComponent(keyword);
        const results = rows.map((row, index) => ({
          ref: fullRef(`search-result=amazon:${encoded}:${index + 1}`),
          text: describeRow(row, index + 1)
        }));
        return { ok: true, latencyMs: Date.now() - startedAt, results };
      } catch (error) {
        return searchFailure(startedAt, error?.message || '搜索失败');
      }
    }
  }
};
