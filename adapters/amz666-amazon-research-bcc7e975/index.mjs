const ADAPTER = 'amz666-amazon-research-bcc7e975';

const PRODUCT_SOURCE = 'amz666_get_asin_detail';
const REVIEW_SOURCE = 'amz666_get_product_reviews';
const TREND_SOURCE = 'amz666_get_aba_rank_trend';

const ASIN_RE = /^[A-Z0-9]{10}$/i;
const REVIEW_PAGE_SIZE = 10;
const AUTH_ERROR_RE = /unauthor|forbidden|auth|api[\s_-]*key|bearer|token|401|403/i;
const NOT_FOUND_ERROR_RE = /not[\s_-]*found|no[\s_-]*(product|data|review)|不存在|未找到/i;

function codedError(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function invalidAddress(message) {
  return codedError(message, 'OBJECT_INVALID_REF');
}

function parseAsin(raw) {
  const asin = String(raw ?? '').trim().toUpperCase();
  if (!ASIN_RE.test(asin)) throw invalidAddress('无效的 ASIN，应为 10 位字母或数字');
  return asin;
}

function parseKeyword(raw) {
  let keyword;
  try {
    keyword = decodeURIComponent(raw);
  } catch {
    throw invalidAddress('趋势关键词的 URL 编码无效');
  }
  keyword = keyword.trim();
  if (!keyword) throw invalidAddress('趋势关键词不能为空');
  return keyword;
}

function parseReviewPage(raw) {
  if (raw === undefined) return 1;
  const page = Number(raw);
  if (!Number.isSafeInteger(page) || page < 1) throw invalidAddress('评论页码无效');
  return page;
}

function parseReview(value) {
  const match = /^([^:]+)(?::([1-9]\d*))?$/.exec(value);
  if (!match) throw invalidAddress('评论地址格式应为 review=<asin>[:<page>]');
  return { asin: parseAsin(match[1]), page: parseReviewPage(match[2]) };
}

function parseAddress(address) {
  if (typeof address !== 'string' || !address) throw invalidAddress('地址不能为空');
  if (address.startsWith('product=')) {
    return { type: 'product', asin: parseAsin(address.slice('product='.length)) };
  }
  if (address.startsWith('review=')) {
    return { type: 'review', ...parseReview(address.slice('review='.length)) };
  }
  if (address.startsWith('trend=')) {
    return { type: 'trend', keyword: parseKeyword(address.slice('trend='.length)) };
  }
  throw invalidAddress('未知地址类型，仅支持 product、review、trend');
}

function readText(result) {
  if (!result || !Array.isArray(result.content)) return '';
  return result.content
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join(' ')
    .slice(0, 500);
}

function throwToolError(result) {
  const text = readText(result).replace(/\s+/g, ' ').trim().slice(0, 300);
  let code;
  if (AUTH_ERROR_RE.test(text)) code = 'OBJECT_AUTH_REQUIRED';
  else if (NOT_FOUND_ERROR_RE.test(text)) code = 'OBJECT_NOT_FOUND';
  throw codedError(text ? `上游读取失败：${text}` : '上游读取失败', code);
}

function parsePayload(result) {
  if (result.structuredContent != null) return result.structuredContent;
  const text = readText(result).trim();
  if (!text) throw codedError('上游未返回可解析的数据');
  try {
    return JSON.parse(text);
  } catch {
    throw codedError('上游返回的文本不是合法 JSON');
  }
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function errorMessage(error) {
  if (error instanceof Error && error.message) return error.message;
  return String(error ?? '未知错误');
}

async function callReadTool(ctx, source, args) {
  let result;
  try {
    result = await ctx.mcp.call(source, args);
  } catch (error) {
    throw codedError(`上游调用失败：${errorMessage(error)}`);
  }
  if (!result || result.isError) throwToolError(result);
  const data = parsePayload(result);
  if (!isRecord(data)) throw codedError('上游返回的数据格式无效');
  return data;
}

function reviewCount(data) {
  for (const key of ['reviews', 'items', 'results']) {
    if (Array.isArray(data[key])) return data[key].length;
  }
  return null;
}

function reviewLink(asin, page, text) {
  const suffix = page > 1 ? `:${page}` : '';
  return { ref: `${ADAPTER}@review=${asin}${suffix}`, text };
}

async function resolveProduct(asin, ctx) {
  const data = await callReadTool(ctx, PRODUCT_SOURCE, { asin });
  return {
    type: 'product',
    data,
    links: {
      reviews: {
        ref: `${ADAPTER}@review=${asin}`,
        text: '查看该 ASIN 的客户评论'
      }
    }
  };
}

async function resolveReview(target, ctx) {
  const data = await callReadTool(ctx, REVIEW_SOURCE, {
    asin: target.asin,
    page: target.page
  });
  const links = {};
  if (target.page > 1) {
    links.prev = reviewLink(target.asin, target.page - 1, '上一页评论');
  }
  if (reviewCount(data) === REVIEW_PAGE_SIZE) {
    links.next = reviewLink(target.asin, target.page + 1, '下一页评论');
  }
  return { type: 'review', data, links };
}

async function resolveTrend(keyword, ctx) {
  const data = await callReadTool(ctx, TREND_SOURCE, { keywords: [keyword] });
  return { type: 'trend', data };
}

export async function resolve(address, options, ctx) {
  const target = parseAddress(address);
  if (target.type === 'product') return resolveProduct(target.asin, ctx);
  if (target.type === 'review') return resolveReview(target, ctx);
  return resolveTrend(target.keyword, ctx);
}
