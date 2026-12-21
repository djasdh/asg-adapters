import { createHash } from 'node:crypto';

const ADAPTER_ID = 'market-news-b4ba7cb4';
const SRC_NEWS = 'market_news_b4ba7cb4_news_sample';
const SRC_COINS = 'market_news_b4ba7cb4_list_supported_coins';
const SRC_CATALOGUE = 'market_news_b4ba7cb4_market_catalogue';

const ARTICLE_KEYS = ['articles', 'items', 'news', 'results', 'records', 'headlines', 'rows', 'stories', 'sample', 'data'];
const COIN_KEYS = ['coins', 'tickers', 'news_tickers', 'newsTickers', 'symbols', 'items', 'markets', 'market_snapshot', 'market_coins', 'results', 'data'];
const CATALOGUE_KEYS = ['tools', 'items', 'apis', 'endpoints', 'services', 'catalogue', 'catalog', 'data'];

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function errorText(result) {
  if (!result || !Array.isArray(result.content)) return '';
  return result.content
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join(' ');
}

function parseToolResult(result) {
  if (!result || result.isError) {
    const text = errorText(result) || '上游工具返回错误';
    const code = /402|payment|unauthori[sz]ed|authentication|bearer|pass/i.test(text)
      ? 'OBJECT_AUTH_REQUIRED'
      : 'OBJECT_UPSTREAM_ERROR';
    throw fail(code, text.replace(/\s+/g, ' ').slice(0, 300));
  }
  if (result.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }
  const text = errorText(result);
  if (!text) throw fail('OBJECT_UPSTREAM_ERROR', '上游未返回可解析内容');
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

async function callTool(source, args, ctx) {
  let result;
  try {
    result = await ctx.mcp.call(source, args);
  } catch (error) {
    throw fail('OBJECT_UPSTREAM_ERROR', `调用上游失败: ${error && error.message ? error.message : String(error)}`);
  }
  return parseToolResult(result);
}

function collectArrays(value, keys) {
  if (Array.isArray(value)) return value;
  if (!value || typeof value !== 'object') return [];
  const out = [];
  for (const key of keys) {
    if (Array.isArray(value[key])) out.push(...value[key]);
  }
  if (Array.isArray(value.data)) out.push(...value.data);
  else if (value.data && typeof value.data === 'object') out.push(...collectArrays(value.data, keys));
  return out;
}

function field(record, names) {
  if (!record || typeof record !== 'object') return '';
  for (const name of names) {
    const value = record[name];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

function digest(text) {
  return createHash('sha256').update(text).digest('hex').slice(0, 32);
}

function articleLocator(article) {
  if (!article || typeof article !== 'object') return '';
  const url = field(article, ['url', 'link', 'article_url', 'articleUrl', 'permalink', 'source_url']);
  if (url) return `u:${url}`;
  const id = field(article, ['id', 'article_id', 'articleId', 'uuid', 'hash', 'row_hash', 'news_id']);
  if (id) return `i:${id}`;
  const title = field(article, ['title', 'headline']);
  if (!title) return '';
  const published = field(article, ['published_at', 'publishedAt', 'published', 'timestamp', 'date', 'created_at']);
  const source = field(article, ['publisher', 'source', 'site']);
  return `h:${digest(`${title}|${published}|${source}`)}`;
}

function encodeLocator(locator) {
  return encodeURIComponent(locator);
}

function decodeLocator(token) {
  let decoded;
  try {
    decoded = decodeURIComponent(token);
  } catch {
    throw fail('OBJECT_INVALID_REF', '新闻地址编码无效');
  }
  if (!/^(u|i|h):.+/.test(decoded)) throw fail('OBJECT_INVALID_REF', '未知的新闻地址');
  return decoded;
}

function articleText(article) {
  const title = field(article, ['title', 'headline']);
  const summary = field(article, ['summary', 'description', 'snippet', 'excerpt', 'content']);
  const publisher = field(article, ['publisher', 'source', 'author', 'site']);
  const published = field(article, ['published_at', 'publishedAt', 'published', 'timestamp', 'date', 'created_at']);
  const score = typeof article.impact_score === 'number'
    ? String(article.impact_score)
    : (typeof article.score === 'number' ? String(article.score) : '');
  const reason = field(article, ['reason', 'impact_reason', 'ai_reason']);
  const parts = [title, summary, publisher, published, score ? `impact ${score}` : '', reason].filter(Boolean);
  return parts.join(' — ').replace(/\s+/g, ' ').slice(0, 600);
}

function coinTicker(item) {
  if (typeof item === 'string') return item.trim();
  if (!item || typeof item !== 'object') return '';
  return field(item, ['ticker', 'symbol', 'coin', 'code', 'id', 'name']);
}

function coinEntries(payload) {
  const out = [];
  const seen = new Set();
  for (const item of collectArrays(payload, COIN_KEYS)) {
    const ticker = coinTicker(item);
    if (!ticker) continue;
    const key = ticker.toUpperCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ ticker, raw: typeof item === 'string' ? { ticker: item } : item });
  }
  return out;
}

function catalogueEntries(payload) {
  const direct = collectArrays(payload, CATALOGUE_KEYS);
  if (direct.length) return direct;
  const source = payload && typeof payload === 'object' && payload.data && typeof payload.data === 'object' && !Array.isArray(payload.data)
    ? payload.data
    : payload;
  if (!source || typeof source !== 'object' || Array.isArray(source)) return [];
  const entries = [];
  for (const [name, value] of Object.entries(source)) {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      entries.push({ name, ...value });
    }
  }
  return entries;
}

function entryName(entry) {
  return field(entry, ['name', 'tool', 'id', 'tool_name', 'toolName', 'key']);
}

export async function resolve(address, { signal, version }, ctx) {
  const news = /^news=([^\s]+)$/.exec(address);
  if (news) {
    const locator = decodeLocator(news[1]);
    const payload = await callTool(SRC_NEWS, {}, ctx);
    const article = collectArrays(payload, ARTICLE_KEYS)
      .find((item) => item && typeof item === 'object' && articleLocator(item) === locator);
    if (!article) throw fail('OBJECT_NOT_FOUND', '免费新闻样本中未找到该文章');
    return { type: 'news', data: article };
  }

  const coin = /^coin=([A-Za-z0-9._-]{1,30})$/.exec(address);
  if (coin) {
    const wanted = coin[1].toUpperCase();
    const payload = await callTool(SRC_COINS, {}, ctx);
    const entry = coinEntries(payload).find((item) => item.ticker.toUpperCase() === wanted);
    if (!entry) throw fail('OBJECT_NOT_FOUND', '未找到该币种或新闻代码');
    return { type: 'coin', data: entry.raw };
  }

  const api = /^api=([A-Za-z0-9_.-]{1,80})$/.exec(address);
  if (api) {
    const payload = await callTool(SRC_CATALOGUE, {}, ctx);
    const entry = catalogueEntries(payload).find((item) => item && typeof item === 'object' && entryName(item) === api[1]);
    if (!entry) throw fail('OBJECT_NOT_FOUND', 'API 目录中未找到该工具');
    return { type: 'api', data: entry };
  }

  throw fail('OBJECT_INVALID_REF', '未知地址，仅支持 news、coin、api');
}

export const engine = {
  id: 'gateway.search:market-news-b4ba7cb4',
  group: 'gateway.search',
  name: 'market-news-b4ba7cb4',
  displayName: 'Market News API 免费样本',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: ['bitcoin ETF', 'ethereum', 'macro']
  }],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const cleaned = typeof query === 'string' ? query.trim() : '';
        if (!cleaned) throw fail('QUERY_REQUIRED', '查询关键词不能为空');
        const payload = await callTool(SRC_NEWS, {}, ctx);
        const terms = cleaned.toLowerCase().split(/\s+/).filter(Boolean);
        const requested = Number(options && options.recallLimit);
        const limit = Number.isFinite(requested) && requested > 0 ? Math.min(Math.floor(requested), 50) : 10;
        const results = [];
        for (const article of collectArrays(payload, ARTICLE_KEYS)) {
          if (!article || typeof article !== 'object') continue;
          const locator = articleLocator(article);
          const text = articleText(article);
          if (!locator || !text) continue;
          const haystack = text.toLowerCase();
          if (!terms.every((term) => haystack.includes(term))) continue;
          results.push({
            ref: `${ADAPTER_ID}@news=${encodeLocator(locator)}`,
            text
          });
          if (results.length >= limit) break;
        }
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: error && error.message ? error.message : '搜索失败' }
        };
      }
    }
  }
};
