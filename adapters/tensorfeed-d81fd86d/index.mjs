const ADAPTER_ID = 'tensorfeed-d81fd86d';
const MODEL_PREFIX = 'model=';
const NEWS_PREFIX = 'news=';
const LATEST_PREFIX = 'news=latest';
const ARTICLE_PREFIX = 'news=article?';
const MODEL_LINE_RE = /^    (.+?): Input (Free|\$\d+(?:\.\d+)?), Output (Free|\$\d+(?:\.\d+)?), Context ([^,]+), Released (.+?)\s*$/;

function invalidRef(message) {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function objectNotFound(message) {
  return Object.assign(new Error(message), { code: 'OBJECT_NOT_FOUND' });
}

function oneLine(value, maxLength = 300) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  return text.length > maxLength ? `${text.slice(0, maxLength - 1)}…` : text;
}

function cleanError(error) {
  const raw = error instanceof Error ? error.message : String(error);
  return oneLine(raw, 500);
}

function resultText(result) {
  if (!result || !Array.isArray(result.content)) {
    return result && result.structuredContent ? JSON.stringify(result.structuredContent) : '';
  }
  return result.content
    .filter((item) => item && item.type === 'text' && typeof item.text === 'string')
    .map((item) => item.text)
    .join('\n');
}

async function callTool(ctx, tool, args, signal) {
  let result;
  try {
    result = signal
      ? await ctx.mcp.call(tool, args, { signal })
      : await ctx.mcp.call(tool, args);
  } catch (error) {
    throw new Error(`上游工具 ${tool} 调用失败: ${cleanError(error)}`);
  }
  const text = resultText(result);
  if (result && result.isError) {
    throw new Error(`上游工具 ${tool} 返回错误: ${oneLine(text || '未提供错误详情', 500)}`);
  }
  if (!text) throw new Error(`上游工具 ${tool} 未返回文本数据`);
  return text;
}

function decodeSegment(segment, label) {
  let value;
  try {
    value = decodeURIComponent(segment).trim();
  } catch {
    throw invalidRef(`${label} 的 URL 编码无效`);
  }
  if (!value) throw invalidRef(`${label} 不能为空`);
  return value;
}

function parseModelAddress(address) {
  const parts = address.slice(MODEL_PREFIX.length).split('/');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    throw invalidRef('模型地址应为 model=<provider>/<model>，两段均需 URL 编码');
  }
  return {
    provider: decodeSegment(parts[0], 'provider'),
    name: decodeSegment(parts[1], '模型名'),
  };
}

function normalizeKey(value) {
  return value.trim().replace(/\s+/g, ' ').toLowerCase();
}

function parsePrice(raw) {
  return raw === 'Free' ? 0 : Number(raw.slice(1));
}

function parseContext(raw) {
  const match = /^(\d+(?:\.\d+)?)\s*([KkMm])$/.exec(raw.trim());
  if (!match) return null;
  const amount = Number(match[1]);
  if (!Number.isFinite(amount)) return null;
  return Math.round(amount * (match[2].toLowerCase() === 'm' ? 1000000 : 1000));
}

function makeModel(provider, match) {
  const contextRaw = match[4].trim();
  return {
    provider,
    name: match[1].trim(),
    inputPricePerMillionUSD: parsePrice(match[2]),
    outputPricePerMillionUSD: parsePrice(match[3]),
    contextWindow: parseContext(contextRaw),
    contextWindowRaw: contextRaw,
    released: match[5].trim(),
  };
}

function parseModelPricing(text) {
  const models = [];
  let provider = null;
  for (const line of text.split(/\r?\n/)) {
    const providerMatch = /^  (\S.*):\s*$/.exec(line);
    if (providerMatch) {
      provider = providerMatch[1].trim();
      continue;
    }
    const modelMatch = MODEL_LINE_RE.exec(line);
    if (modelMatch && provider) models.push(makeModel(provider, modelMatch));
  }
  return models;
}

function newArticle(title) {
  return { title, source: '', url: '', snippet: '', publishedAt: '' };
}

function applyNewsHeader(article, line) {
  if (line.startsWith('   Source: ')) {
    article.source = line.slice('   Source: '.length).trim();
    return true;
  }
  if (line.startsWith('   URL: ')) {
    article.url = line.slice('   URL: '.length).trim();
    return true;
  }
  if (line.startsWith('   Published: ')) {
    article.publishedAt = line.slice('   Published: '.length).trim();
    return true;
  }
  return false;
}

function isNewsBoundary(line) {
  return line.startsWith('Source: ') || line.startsWith('Next:') || line.trim() === '';
}

function appendSnippet(article, line) {
  if (!article.url || article.publishedAt) return;
  const chunk = line.trim();
  if (chunk) article.snippet = article.snippet ? `${article.snippet}\n${chunk}` : chunk;
}

function parseNewsText(text) {
  const articles = [];
  let current = null;
  for (const line of text.split(/\r?\n/)) {
    const header = /^\d+\.\s+(.*)$/.exec(line);
    if (header) {
      current = newArticle(header[1].trim());
      articles.push(current);
      continue;
    }
    if (!current) continue;
    if (applyNewsHeader(current, line)) {
      if (current.publishedAt) current = null;
      continue;
    }
    if (!isNewsBoundary(line)) appendSnippet(current, line);
  }
  return articles.filter((article) => article.url);
}

function singleParam(params, name) {
  const values = params.getAll(name);
  if (values.length > 1) throw invalidRef(`参数 ${name} 不能重复`);
  return values.length === 0 ? undefined : values[0];
}

function parseCategory(params) {
  const raw = singleParam(params, 'category');
  if (raw === undefined) return undefined;
  const category = raw.trim();
  if (!category || category.length > 100) {
    throw invalidRef('category 必须为 1-100 个字符');
  }
  return category;
}

function parseLimit(params) {
  const raw = singleParam(params, 'limit');
  if (raw === undefined) return 10;
  if (!/^\d{1,2}$/.test(raw)) throw invalidRef('limit 必须为 1-50 的整数');
  const limit = Number(raw);
  if (limit < 1 || limit > 50) throw invalidRef('limit 必须为 1-50 的整数');
  return limit;
}

function parseLatestParams(address) {
  const query = address.length > LATEST_PREFIX.length
    ? address.slice(LATEST_PREFIX.length + 1)
    : '';
  const params = new URLSearchParams(query);
  for (const key of new Set(params.keys())) {
    if (key !== 'category' && key !== 'limit') {
      throw invalidRef(`不支持的新闻参数: ${key}`);
    }
  }
  return { category: parseCategory(params), limit: parseLimit(params) };
}

function parseArticleUrl(address) {
  const params = new URLSearchParams(address.slice(ARTICLE_PREFIX.length));
  const keys = [...params.keys()];
  if (keys.length !== 1 || keys[0] !== 'url') {
    throw invalidRef('新闻文章地址只接受一个 url 参数');
  }
  const url = (params.get('url') || '').trim();
  if (!/^https?:\/\//i.test(url)) {
    throw invalidRef('新闻文章 url 必须是 http(s) 地址');
  }
  return url;
}

function modelRef(provider, name) {
  return `${ADAPTER_ID}@model=${encodeURIComponent(provider)}/${encodeURIComponent(name)}`;
}

function articleRef(url) {
  return `${ADAPTER_ID}@news=article?url=${encodeURIComponent(url)}`;
}

async function loadModels(ctx, signal) {
  const text = await callTool(ctx, 'get_model_pricing', {}, signal);
  return parseModelPricing(text);
}

async function loadLatestArticles(ctx, signal) {
  const text = await callTool(ctx, 'get_ai_news', { limit: 50 }, signal);
  return parseNewsText(text);
}

async function readModel(target, ctx, signal) {
  const models = await loadModels(ctx, signal);
  const providerKey = normalizeKey(target.provider);
  const nameKey = normalizeKey(target.name);
  const found = models.find(
    (model) => normalizeKey(model.provider) === providerKey && normalizeKey(model.name) === nameKey,
  );
  if (!found) {
    throw objectNotFound(`未在 TensorFeed 模型目录中找到 ${target.provider}/${target.name}`);
  }
  return found;
}

async function readNewsFeed(address, ctx, signal) {
  const { category, limit } = parseLatestParams(address);
  const args = { limit };
  if (category) args.category = category;
  const text = await callTool(ctx, 'get_ai_news', args, signal);
  const articles = parseNewsText(text);
  return {
    type: 'news',
    data: { kind: 'feed', category: category ?? null, limit, articles },
  };
}

async function readNewsArticle(address, ctx, signal) {
  const url = parseArticleUrl(address);
  const articles = await loadLatestArticles(ctx, signal);
  const article = articles.find((item) => item.url === url);
  if (!article) {
    throw objectNotFound('当前最新 50 条 TensorFeed 新闻中未找到该文章 URL');
  }
  return { type: 'news', data: { kind: 'article', article } };
}

async function readNews(address, ctx, signal) {
  if (address === LATEST_PREFIX || address.startsWith(`${LATEST_PREFIX}?`)) {
    return readNewsFeed(address, ctx, signal);
  }
  if (address.startsWith(ARTICLE_PREFIX)) {
    return readNewsArticle(address, ctx, signal);
  }
  throw invalidRef('新闻地址应为 news=latest... 或 news=article?url=...');
}

export async function resolve(address, { signal } = {}, ctx) {
  if (typeof address !== 'string') throw invalidRef('地址必须为字符串');
  if (address.startsWith(MODEL_PREFIX)) {
    const target = parseModelAddress(address);
    const data = await readModel(target, ctx, signal);
    return { type: 'model', data };
  }
  if (address.startsWith(NEWS_PREFIX)) return readNews(address, ctx, signal);
  throw invalidRef(`未知地址: ${oneLine(address, 80)}`);
}

function queryTokens(query) {
  return [...new Set(
    query.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((token) => token.length >= 2),
  )];
}

function matchScore(haystack, queryLower, tokens) {
  let score = haystack.includes(queryLower) ? 8 : 0;
  for (const token of tokens) {
    if (haystack.includes(token)) score += token.length >= 4 ? 2 : 1;
  }
  return score;
}

function modelSearchText(model) {
  return `model pricing ${model.provider} ${model.name} context ${model.contextWindowRaw} released ${model.released}`.toLowerCase();
}

function newsSearchText(article) {
  return `news article ${article.title} ${article.snippet} ${article.source}`.toLowerCase();
}

function formatPrice(value) {
  return Number.isFinite(value) ? `$${value}/1M` : '未知';
}

function modelSearchResult(model) {
  return {
    ref: modelRef(model.provider, model.name),
    text: oneLine(
      `${model.provider} ${model.name} — 输入 ${formatPrice(model.inputPricePerMillionUSD)}，输出 ${formatPrice(model.outputPricePerMillionUSD)}，上下文 ${model.contextWindowRaw}，发布 ${model.released}`,
    ),
  };
}

function newsSearchResult(article) {
  return {
    ref: articleRef(article.url),
    text: oneLine(`${article.title} — ${article.source} (${article.publishedAt}) ${article.url}`, 320),
  };
}

function rankCandidates(query, models, articles) {
  const lower = query.toLowerCase();
  const tokens = queryTokens(query);
  const rows = [
    ...models.map((model) => ({
      score: matchScore(modelSearchText(model), lower, tokens),
      result: modelSearchResult(model),
    })),
    ...articles.map((article) => ({
      score: matchScore(newsSearchText(article), lower, tokens),
      result: newsSearchResult(article),
    })),
  ];
  return rows
    .filter((row) => row.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((row) => row.result);
}

function resolveRecallLimit(options) {
  const raw = Number(options && options.recallLimit);
  if (!Number.isFinite(raw) || raw <= 0) return 10;
  return Math.min(50, Math.max(1, Math.floor(raw)));
}

export const engine = {
  id: 'gateway.search:tensorfeed',
  group: 'gateway.search',
  name: 'tensorfeed',
  displayName: 'TensorFeed AI 模型与新闻',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['Claude Sonnet', 'OpenAI'],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const q = String(query ?? '').trim();
        if (!q) return { ok: true, latencyMs: Date.now() - started, results: [] };
        const settings = options || {};
        const [models, articles] = await Promise.all([
          loadModels(ctx, settings.signal),
          loadLatestArticles(ctx, settings.signal),
        ]);
        const results = rankCandidates(q, models, articles)
          .slice(0, resolveRecallLimit(settings));
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: cleanError(error) || '上游搜索失败' },
        };
      }
    },
  },
};
