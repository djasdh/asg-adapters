const ADAPTER = 'cleanscrape-google-data-1a662aad';
const FLIGHTS_TOOL = 'cleanscrape--google-flights-scraper';
const NEWS_TOOL = 'cleanscrape--google-news-scraper';
const TRENDING_TOOL = 'cleanscrape--google-trends-trending-now';

function fail(message, code = 'UPSTREAM_ERROR') {
  throw Object.assign(new Error(message), { code });
}

function resultText(result) {
  if (!result || !Array.isArray(result.content)) return '';
  return result.content
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n');
}

function parsePayload(result) {
  if (!result || result.isError) fail('上游读取失败');
  if (result.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }
  const text = resultText(result).trim();
  if (!text) fail('上游未返回数据');
  try {
    return JSON.parse(text);
  } catch {
    fail('上游响应不是可解析的 JSON');
  }
}

function itemArray(payload) {
  const candidates = [payload, payload?.data, payload?.result];
  for (const candidate of candidates) {
    if (Array.isArray(candidate)) return candidate;
    if (candidate && typeof candidate === 'object') {
      for (const key of ['items', 'results', 'datasetItems']) {
        if (Array.isArray(candidate[key])) return candidate[key];
      }
    }
  }
  fail('无法识别上游结果列表');
}

async function callActor(tool, args, ctx) {
  const result = await ctx.mcp.call(tool, args);
  if (!result || result.isError) {
    const detail = resultText(result);
    if (/auth|token|401|403|unauthor/i.test(detail)) {
      fail('上游需要 Apify 授权', 'OBJECT_AUTH_REQUIRED');
    }
    fail(detail ? `上游读取失败: ${detail.slice(0, 200)}` : '上游读取失败');
  }
  return result;
}

function parseIndex(params) {
  const raw = params.get('i');
  if (!raw || !/^\d+$/.test(raw)) fail('索引无效', 'OBJECT_INVALID_REF');
  const index = Number(raw);
  if (!Number.isSafeInteger(index)) fail('索引无效', 'OBJECT_INVALID_REF');
  return index;
}

function parseFlight(address) {
  const params = new URLSearchParams(address.slice('flight?'.length));
  const from = params.get('from');
  const to = params.get('to');
  const date = params.get('date');
  if (!/^[A-Z]{3}$/.test(from || '') || !/^[A-Z]{3}$/.test(to || '')) {
    fail('机场代码无效', 'OBJECT_INVALID_REF');
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) {
    fail('日期格式无效', 'OBJECT_INVALID_REF');
  }
  return { from, to, date, index: parseIndex(params) };
}

function parseNews(address) {
  const params = new URLSearchParams(address.slice('news?'.length));
  const query = (params.get('q') || '').trim();
  if (!query) fail('查询词不能为空', 'OBJECT_INVALID_REF');
  return { query, index: parseIndex(params) };
}

function parseTrend(address) {
  const params = new URLSearchParams(address.slice('trend?'.length));
  const geo = params.get('geo');
  if (!/^[A-Z]{2}$/.test(geo || '')) fail('国家或地区代码无效', 'OBJECT_INVALID_REF');
  return { geo, index: parseIndex(params) };
}

function pickItem(items, index) {
  const item = items[index];
  if (!item || typeof item !== 'object') fail('未找到对应记录', 'OBJECT_NOT_FOUND');
  return item;
}

export async function resolve(address, { signal, version }, ctx) {
  if (typeof address !== 'string') fail('未知地址', 'OBJECT_INVALID_REF');
  if (address.startsWith('flight?')) {
    const { from, to, date, index } = parseFlight(address);
    const result = await callActor(
      FLIGHTS_TOOL,
      { origin: from, destination: to, departureDate: date, maxItems: index + 1 },
      ctx
    );
    return { type: 'flight', data: pickItem(itemArray(parsePayload(result)), index) };
  }
  if (address.startsWith('news?')) {
    const { query, index } = parseNews(address);
    const result = await callActor(NEWS_TOOL, { query, maxItems: index + 1 }, ctx);
    return { type: 'news', data: pickItem(itemArray(parsePayload(result)), index) };
  }
  if (address.startsWith('trend?')) {
    const { geo, index } = parseTrend(address);
    const result = await callActor(TRENDING_TOOL, { geo, maxItems: index + 1 }, ctx);
    return { type: 'trend', data: pickItem(itemArray(parsePayload(result)), index) };
  }
  fail('未知地址', 'OBJECT_INVALID_REF');
}

function oneLine(value) {
  return String(value).replace(/\s+/g, ' ').trim();
}

function stringField(item, keys) {
  for (const key of keys) {
    if (typeof item?.[key] === 'string' && item[key].trim()) return oneLine(item[key]);
  }
  return '';
}

function newsText(item) {
  const title = stringField(item, ['title', 'headline']);
  const snippet = stringField(item, ['snippet', 'description', 'summary']);
  const source = stringField(item, ['source', 'publisher', 'sourceName']);
  const date = stringField(item, ['publishedAt', 'date', 'publishedDate']);
  const parts = [title, snippet, source, date].filter(Boolean);
  if (parts.length) return parts.join(' · ').slice(0, 1000);
  return oneLine(JSON.stringify(item)).slice(0, 500) || '（上游返回了空记录）';
}

export const engine = {
  id: 'gateway.search:cleanscrape-google-data-1a662aad',
  group: 'gateway.search',
  name: 'cleanscrape-google-news',
  displayName: 'CleanScrape Google News',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['latest AI regulation news', 'climate summit']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const q = String(query ?? '').trim();
        if (!q) throw new Error('查询词不能为空');
        const requested = Number(options?.recallLimit);
        const limit = Math.max(1, Math.min(Number.isFinite(requested) ? Math.floor(requested) : 10, 20));
        const result = await callActor(NEWS_TOOL, { query: q, maxItems: limit }, ctx);
        const items = itemArray(parsePayload(result)).slice(0, limit);
        const results = items.map((item, index) => ({
          ref: `${ADAPTER}@news?q=${encodeURIComponent(q)}&i=${index}`,
          text: newsText(item)
        }));
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: error?.message || '搜索失败' }
        };
      }
    }
  }
};
