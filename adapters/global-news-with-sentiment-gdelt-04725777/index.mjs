const SOURCE_KEY = 'gn_gdelt_news_actor';

const CONTAINER_KEYS = ['items', 'results', 'datasetItems', 'articles', 'data', 'output', 'result', 'value'];
const URL_KEYS = ['url', 'link', 'articleUrl', 'article_url', 'sourceUrl', 'source_url', 'documentUrl', 'document_url', 'documentIdentifier', 'documentidentifier'];
const TITLE_KEYS = ['title', 'headline', 'articleTitle', 'article_title', 'name'];
const DOMAIN_KEYS = ['domain', 'sourceDomain', 'source_domain', 'sourcecommonname', 'sourceCommonName'];
const LANGUAGE_KEYS = ['language', 'lang'];
const COUNTRY_KEYS = ['sourcecountry', 'sourceCountry', 'source_country', 'country'];
const DATE_KEYS = ['seendate', 'seenDate', 'seen_date', 'publishedAt', 'published_at', 'published', 'date', 'datetime', 'timestamp'];
const IMAGE_KEYS = ['socialimage', 'socialImage', 'image', 'imageUrl', 'image_url', 'thumbnail', 'thumbnailUrl'];
const PEOPLE_KEYS = ['people', 'persons', 'personNames'];
const COMPANY_KEYS = ['companies', 'organizations', 'orgs', 'companiesList'];
const PLACE_KEYS = ['places', 'locations', 'placesList'];
const SENTIMENT_KEYS = ['sentiment', 'sentimentAnalysis', 'sentiment_analysis', 'tone'];
const TONE_KEYS = ['tone', 'toneScore', 'tone_score'];

function adapterError(message, code) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function textFromContent(result) {
  const content = result && result.content;
  if (!Array.isArray(content)) return '';
  return content
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
}

function authFailure(message) {
  return /unauthori[sz]ed|forbidden|401|403|token|authenticat|oauth|apify api/i.test(String(message));
}

function upstreamFailure(result) {
  const detail = textFromContent(result) || '上游返回错误';
  if (authFailure(detail)) return adapterError(`Apify 鉴权失败：${detail}`, 'UPSTREAM_AUTH');
  return adapterError(`上游读取失败：${detail}`, 'UPSTREAM_ERROR');
}

function parseJsonText(text) {
  const trimmed = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  try {
    return JSON.parse(trimmed);
  } catch (_) {
    // 继续尝试截取文本中的 JSON 片段。
  }
  const starts = [trimmed.indexOf('['), trimmed.indexOf('{')].filter((index) => index >= 0);
  if (!starts.length) return null;
  const start = Math.min(...starts);
  const end = Math.max(trimmed.lastIndexOf(']'), trimmed.lastIndexOf('}'));
  if (end <= start) return null;
  try {
    return JSON.parse(trimmed.slice(start, end + 1));
  } catch (_) {
    return null;
  }
}

function decodePayload(result) {
  if (!result) throw adapterError('上游无响应', 'UPSTREAM_ERROR');
  if (result.isError) throw upstreamFailure(result);
  if (result.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }
  const text = textFromContent(result);
  const parsed = text ? parseJsonText(text) : null;
  if (parsed === null) throw adapterError('上游响应不是有效 JSON', 'UPSTREAM_BAD_RESPONSE');
  return parsed;
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function pick(value, keys) {
  if (!value || typeof value !== 'object') return undefined;
  for (const key of keys) {
    if (value[key] !== undefined && value[key] !== null) return value[key];
  }
  return undefined;
}

function collectArray(node, depth = 0) {
  if (Array.isArray(node)) return node;
  if (!node || typeof node !== 'object' || depth > 4) return null;
  for (const key of CONTAINER_KEYS) {
    const found = collectArray(node[key], depth + 1);
    if (Array.isArray(found)) return found;
  }
  return null;
}

function extractArticles(payload) {
  const list = collectArray(payload);
  if (Array.isArray(list)) return list.filter(isObject);
  if (isObject(payload) && asText(pick(payload, URL_KEYS))) return [payload];
  return [];
}

async function fetchRaw(query, ctx) {
  let result;
  try {
    result = await ctx.mcp.call(SOURCE_KEY, { query });
  } catch (error) {
    const detail = error && error.message ? error.message : String(error);
    throw adapterError(detail, authFailure(detail) ? 'UPSTREAM_AUTH' : 'UPSTREAM_ERROR');
  }
  return decodePayload(result);
}

async function fetchArticles(query, ctx) {
  const payload = await fetchRaw(query, ctx);
  return extractArticles(payload).map(normalizeArticle).filter(Boolean);
}

function asText(value) {
  if (value === undefined || value === null) return null;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed || null;
  }
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (typeof value === 'object') {
    return asText(pick(value, ['name', 'label', 'title', 'value', 'url']));
  }
  return null;
}

function asNumber(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) return Number(value);
  return null;
}

function objectOrSelf(value) {
  return value && typeof value === 'object' ? value : {};
}

function textLabel(value) {
  if (typeof value !== 'string') return null;
  if (Number.isFinite(Number(value))) return null;
  return asText(value);
}

function objectNames(value) {
  if (Array.isArray(value)) return value.map(asText).filter(Boolean);
  if (typeof value === 'string') return value.split(/[;,|]/).map((item) => item.trim()).filter(Boolean);
  return [];
}

function entityNames(raw, entities, keys) {
  const direct = objectNames(pick(raw, keys));
  if (direct.length) return direct;
  return objectNames(pick(entities, keys));
}

function sentimentInfo(raw) {
  const source = pick(raw, SENTIMENT_KEYS);
  const sourceObj = objectOrSelf(source);
  const rawTone = pick(raw, TONE_KEYS);
  const label = asText(pick(sourceObj, ['label', 'sentiment', 'polarity', 'category']))
    ?? asText(pick(raw, ['sentimentLabel', 'sentiment_label']))
    ?? textLabel(source);
  const score = asNumber(pick(sourceObj, ['score', 'value']))
    ?? asNumber(source)
    ?? asNumber(pick(raw, ['sentimentScore', 'sentiment_score']));
  const tone = asNumber(rawTone)
    ?? asNumber(pick(objectOrSelf(rawTone), ['score', 'value', 'tone']))
    ?? asNumber(pick(sourceObj, ['tone', 'toneScore']));
  return { sentiment: label, sentimentScore: score, tone };
}

function isHttpUrl(value) {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch (_) {
    return false;
  }
}

function hostOf(value) {
  try {
    return new URL(value).hostname || null;
  } catch (_) {
    return null;
  }
}

function imageUrlOf(value) {
  if (value && typeof value === 'object') return asText(pick(value, ['url', 'src', 'href']));
  return asText(value);
}

function normalizeArticle(raw) {
  const url = asText(pick(raw, URL_KEYS));
  if (!url || !isHttpUrl(url)) return null;
  const title = asText(pick(raw, TITLE_KEYS)) || url;
  const domain = asText(pick(raw, DOMAIN_KEYS)) || hostOf(url);
  const info = sentimentInfo(raw);
  const entities = objectOrSelf(pick(raw, ['entities', 'entity', 'ner']));
  return {
    id: url,
    url,
    title,
    domain,
    language: asText(pick(raw, LANGUAGE_KEYS)),
    sourceCountry: asText(pick(raw, COUNTRY_KEYS)),
    seenDate: asText(pick(raw, DATE_KEYS)),
    imageUrl: imageUrlOf(pick(raw, IMAGE_KEYS)),
    sentiment: info.sentiment,
    sentimentScore: info.sentimentScore,
    tone: info.tone,
    people: entityNames(raw, entities, PEOPLE_KEYS),
    companies: entityNames(raw, entities, COMPANY_KEYS),
    places: entityNames(raw, entities, PLACE_KEYS)
  };
}

function buildRef(article, query) {
  return `news=${encodeURIComponent(article.url)};${encodeURIComponent(query)};${encodeURIComponent(article.title || '')}`;
}

function parseNewsRef(address) {
  if (typeof address !== 'string' || !address.startsWith('news=')) return null;
  const parts = address.slice(5).split(';');
  if (parts.length !== 3) return null;
  try {
    const url = decodeURIComponent(parts[0]);
    const query = decodeURIComponent(parts[1]).trim();
    const title = decodeURIComponent(parts[2]).trim();
    if (!isHttpUrl(url) || !query) return null;
    return { url, query, title };
  } catch (_) {
    return null;
  }
}

function findByUrl(articles, url) {
  return articles.find((article) => article.url === url) || null;
}

function toObjectError(error) {
  if (error && error.code === 'UPSTREAM_AUTH') {
    return adapterError('读取全球新闻需要有效的 Apify 凭据', 'OBJECT_AUTH_REQUIRED');
  }
  return error;
}

export async function resolve(address, options, ctx) {
  const ref = parseNewsRef(address);
  if (!ref) throw adapterError('未知的新闻地址', 'OBJECT_INVALID_REF');
  let articles;
  try {
    articles = await fetchArticles(ref.query, ctx);
  } catch (error) {
    throw toObjectError(error);
  }
  let found = findByUrl(articles, ref.url);
  if (!found && ref.title) {
    try {
      const titleQuery = `"${ref.title.replace(/"/g, ' ')}"`;
      const retry = await fetchArticles(titleQuery, ctx);
      found = findByUrl(retry, ref.url);
    } catch (_) {
      // 标题回查失败时按未找到处理。
    }
  }
  if (!found) throw adapterError('未找到该新闻', 'OBJECT_NOT_FOUND');
  return { type: 'news', data: found };
}

function cleanLine(value) {
  return String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
}

function summaryLine(article) {
  const sentiment = article.sentiment || (article.sentimentScore !== null ? `情感分:${article.sentimentScore}` : '');
  const tone = article.tone !== null ? `语调:${article.tone}` : '';
  const parts = [article.title, article.domain, article.seenDate, sentiment, tone].filter(Boolean);
  if (article.people.length) parts.push(`人物:${article.people.slice(0, 3).join(',')}`);
  return cleanLine(parts.join(' | '));
}

function resultLimit(options) {
  const requested = options && Number.isFinite(options.recallLimit) ? Math.floor(options.recallLimit) : 10;
  return Math.min(Math.max(requested, 1), 20);
}

function searchFailure(started, message, kind) {
  return { ok: false, latencyMs: Date.now() - started, error: { kind, message: cleanLine(message) || '读取上游失败' } };
}

function errorInfo(error) {
  const message = error && error.message ? error.message : '读取上游失败';
  if (error && error.code === 'UPSTREAM_AUTH') return { kind: 'auth', message };
  return { kind: 'api', message };
}

export const engine = {
  id: 'gateway.search:global-news-with-sentiment-gdelt-04725777',
  group: 'gateway.search',
  name: 'global-news-gdelt',
  displayName: 'GDELT 全球新闻与情感',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['climate change', 'Tesla earnings', '人工智能']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      const keyword = typeof query === 'string' ? query.trim() : '';
      if (!keyword) return searchFailure(started, '查询词不能为空', 'invalid');
      try {
        const articles = await fetchArticles(keyword, ctx);
        const results = articles.slice(0, resultLimit(options)).map((article) => ({
          ref: buildRef(article, keyword),
          text: summaryLine(article)
        }));
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        const info = errorInfo(error);
        return searchFailure(started, info.message, info.kind);
      }
    }
  }
};
