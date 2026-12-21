const ADAPTER_ID = 'b2b-lead-ats-jobs-shopify-google-new-0bda459d';

const TOOLS = Object.freeze({
  news: 'b2b_lead_google_news_feed',
  store: 'b2b_lead_shopify_catalog',
  email: 'b2b_lead_email_verifier'
});

const NEWS_KEYS = ['items', 'articles', 'news', 'entries', 'results', 'feed', 'datasetItems'];
const STORE_KEYS = ['products', 'items', 'results', 'catalog', 'datasetItems'];
const EMAIL_KEYS = ['emails', 'contacts', 'results', 'items', 'leads', 'datasetItems'];
const NESTED_KEYS = ['data', 'result', 'output', 'details'];

function makeError(message, code) {
  return Object.assign(new Error(message), { code });
}

function invalidRef(message) {
  return makeError(message, 'OBJECT_INVALID_REF');
}

function toLine(value, max = 300) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

function firstValue(object, keys) {
  if (!object || typeof object !== 'object') return undefined;
  for (const key of keys) {
    const value = object[key];
    if (value !== undefined && value !== null && value !== '') return value;
  }
  return undefined;
}

function firstText(object, keys) {
  const value = firstValue(object, keys);
  if (typeof value === 'string') return toLine(value, 500);
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return '';
}

function readType(address) {
  const prefix = `${ADAPTER_ID}@`;
  if (typeof address !== 'string' || !address.startsWith(prefix)) {
    throw invalidRef('未知地址');
  }
  const end = address.indexOf('=', prefix.length);
  if (end === -1) throw invalidRef('地址缺少业务标识');
  return address.slice(prefix.length, end);
}

function readAddress(address, key) {
  const prefix = `${ADAPTER_ID}@${key}=`;
  if (!address.startsWith(prefix)) throw invalidRef('地址对象类型不匹配');
  const raw = address.slice(prefix.length);
  if (!raw) throw invalidRef('地址缺少业务标识');
  return raw;
}

function joinAddress(type, encodedValue) {
  return `${ADAPTER_ID}@${type}=${encodedValue}`;
}

function domainUrl(text) {
  try {
    const candidate = /^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`;
    return new URL(candidate);
  } catch {
    throw invalidRef('域名或网址无效');
  }
}

function validHostname(host) {
  const labels = host.split('.');
  const last = labels[labels.length - 1] || '';
  return host.length <= 253
    && labels.length >= 2
    && /[a-z]/.test(last)
    && labels.every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label));
}

function parseDomain(raw) {
  const text = String(raw ?? '').trim();
  if (!text) throw invalidRef('缺少域名');
  const url = domainUrl(text);
  const allowedProtocol = url.protocol === 'https:' || url.protocol === 'http:';
  if (!allowedProtocol) throw invalidRef('仅支持 HTTP 或 HTTPS 网址');
  if (url.username || url.password) throw invalidRef('网址不能包含凭据');
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (!validHostname(host)) throw invalidRef('域名格式无效');
  return host;
}

function normalizeQuery(raw) {
  const query = String(raw ?? '').replace(/\s+/g, ' ').trim();
  if (!query) throw invalidRef('查询词不能为空');
  if (query.length > 200) throw invalidRef('查询词过长');
  return query;
}

function parseNewsQuery(raw) {
  let decoded;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    throw invalidRef('新闻查询编码无效');
  }
  return normalizeQuery(decoded);
}

function contentText(result) {
  if (!Array.isArray(result?.content)) return '';
  return result.content
    .map((part) => (typeof part?.text === 'string' ? part.text : ''))
    .filter(Boolean)
    .join('\n');
}

function classifyUpstream(message) {
  if (/401|403|unauthori[sz]ed|forbidden|api[_ -]?token|apify_api_token/i.test(message)) {
    return 'OBJECT_AUTH_REQUIRED';
  }
  if (/404|not found|no such/i.test(message)) return 'OBJECT_NOT_FOUND';
  return 'OBJECT_UPSTREAM_ERROR';
}

function parsePayload(result) {
  if (result?.structuredContent !== undefined) return result.structuredContent;
  const text = contentText(result);
  if (!text) throw makeError('上游未返回可解析内容', 'OBJECT_UPSTREAM_ERROR');
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

async function callTool(ctx, tool, args) {
  let result;
  try {
    result = await ctx.mcp.call(tool, args);
  } catch (error) {
    if (error?.code) throw error;
    const message = toLine(error?.message ?? error, 300) || '未知网络错误';
    throw makeError(`上游调用失败：${message}`, classifyUpstream(message));
  }
  if (!result) throw makeError('上游未返回结果', 'OBJECT_UPSTREAM_ERROR');
  if (result.isError) {
    const message = toLine(contentText(result) || '未知工具错误', 300);
    throw makeError(`上游工具报错：${message}`, classifyUpstream(message));
  }
  return parsePayload(result);
}

function findRecords(value, keys) {
  const queue = [{ value, depth: 0 }];
  while (queue.length > 0) {
    const node = queue.shift().value;
    if (Array.isArray(node)) return node;
    if (!node || typeof node !== 'object') continue;
    const direct = keys.map((key) => node[key]).find(Array.isArray);
    if (direct) return direct;
    for (const key of NESTED_KEYS) {
      if (node[key] && typeof node[key] === 'object') {
        queue.push({ value: node[key], depth: 1 });
      }
    }
  }
  return null;
}

function extractText(payload, depth = 0) {
  if (typeof payload === 'string') return payload;
  if (!payload || typeof payload !== 'object' || depth > 2) return '';
  for (const key of ['markdown', 'text', 'content', 'body', 'rss']) {
    if (typeof payload[key] === 'string') return payload[key];
  }
  for (const key of NESTED_KEYS) {
    const text = extractText(payload[key], depth + 1);
    if (text) return text;
  }
  return '';
}

function normalizeNewsItem(item, index) {
  if (typeof item === 'string') {
    return { title: toLine(item, 300), url: '', source: '', publishedAt: '', summary: '' };
  }
  if (!item || typeof item !== 'object') return null;
  return {
    title: firstText(item, ['title', 'headline', 'name']) || `新闻 ${index + 1}`,
    url: firstText(item, ['url', 'link', 'articleUrl', 'sourceUrl']),
    source: firstText(item, ['source', 'publisher', 'sourceName']),
    publishedAt: firstText(item, ['publishedAt', 'published', 'pubDate', 'date']),
    summary: firstText(item, ['summary', 'description', 'snippet', 'content'])
  };
}

function normalizeProduct(item, index) {
  if (typeof item === 'string') return { title: toLine(item, 300), url: '', price: '' };
  if (!item || typeof item !== 'object') return null;
  return {
    title: firstText(item, ['title', 'name', 'productTitle']) || `商品 ${index + 1}`,
    url: firstText(item, ['url', 'link', 'productUrl', 'handle']),
    price: firstValue(item, ['price', 'priceText', 'minPrice']) ?? '',
    sku: firstText(item, ['sku', 'id', 'productId']),
    available: firstValue(item, ['available', 'inStock', 'isAvailable']) ?? null
  };
}

function normalizeContact(item) {
  if (typeof item === 'string') {
    return { email: toLine(item, 320), status: '', verified: null, mx: null, source: '' };
  }
  if (!item || typeof item !== 'object') return null;
  const email = firstText(item, ['email', 'address', 'emailAddress', 'value']);
  if (!email) return null;
  return {
    email,
    status: firstText(item, ['status', 'result', 'verification', 'state']),
    verified: firstValue(item, ['verified', 'isVerified', 'valid', 'mxVerified']) ?? null,
    mx: firstValue(item, ['mx', 'mxRecords', 'hasMx', 'mxProvider']) ?? null,
    source: firstText(item, ['source', 'sourceUrl', 'pageUrl', 'foundOn'])
  };
}

async function fetchNews(ctx, query) {
  const payload = await callTool(ctx, TOOLS.news, { query });
  const records = findRecords(payload, NEWS_KEYS) || [];
  const items = records
    .slice(0, 30)
    .map(normalizeNewsItem)
    .filter(Boolean);
  return { query, items, text: extractText(payload), raw: payload };
}

async function fetchStore(ctx, domain) {
  const storeUrl = `https://${domain}`;
  const payload = await callTool(ctx, TOOLS.store, { storeUrl });
  const records = findRecords(payload, STORE_KEYS) || [];
  const products = records
    .slice(0, 50)
    .map(normalizeProduct)
    .filter(Boolean);
  return { domain, storeUrl, products, raw: payload };
}

async function fetchEmail(ctx, domain) {
  const websiteUrl = `https://${domain}`;
  const payload = await callTool(ctx, TOOLS.email, { websiteUrl });
  const records = findRecords(payload, EMAIL_KEYS) || [];
  const contacts = records
    .slice(0, 50)
    .map(normalizeContact)
    .filter(Boolean);
  return { domain, websiteUrl, contacts, raw: payload };
}

function formatNewsLine(item) {
  const meta = [item.source, item.publishedAt].filter(Boolean).join(' / ');
  const head = meta ? `${item.title}（${meta}）` : item.title;
  return item.summary ? `${head}：${item.summary}` : head;
}

function newsSnippet(data, recallLimit) {
  const requested = Number.isFinite(recallLimit) && recallLimit > 0 ? Math.floor(recallLimit) : 3;
  const count = Math.max(1, Math.min(requested, 3));
  const items = data.items.slice(0, count);
  if (items.length > 0) return toLine(items.map(formatNewsLine).join('；'), 600);
  return toLine(data.text || '', 600);
}

export async function resolve(address, _options, ctx) {
  const type = readType(address);
  if (type === 'news') {
    const query = parseNewsQuery(readAddress(address, 'news'));
    return { type: 'news', data: await fetchNews(ctx, query) };
  }
  if (type === 'store') {
    const domain = parseDomain(readAddress(address, 'store'));
    return { type: 'store', data: await fetchStore(ctx, domain) };
  }
  if (type === 'email') {
    const domain = parseDomain(readAddress(address, 'email'));
    return { type: 'email', data: await fetchEmail(ctx, domain) };
  }
  throw invalidRef('未知地址对象类型');
}

export const engine = {
  id: `gateway.search:${ADAPTER_ID}`,
  group: 'gateway.search',
  name: ADAPTER_ID,
  displayName: 'Google News 关键词新闻',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['artificial intelligence', 'Shopify store acquisition']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const startedAt = Date.now();
      try {
        const normalized = normalizeQuery(query);
        const data = await fetchNews(ctx, normalized);
        const text = newsSnippet(data, options?.recallLimit);
        const results = text
          ? [{ ref: joinAddress('news', encodeURIComponent(normalized)), text }]
          : [];
        return { ok: true, latencyMs: Date.now() - startedAt, results };
      } catch (error) {
        const message = toLine(error?.message ?? '新闻检索失败', 300);
        return {
          ok: false,
          latencyMs: Date.now() - startedAt,
          error: { kind: 'api', message }
        };
      }
    }
  }
};
