const ADAPTER = 'jzoooooon-trendradar-d2744833';
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const PLATFORM_RE = /^[A-Za-z0-9._~-]+$/;
const NEWS_RE = /^news=(\d{4}-\d{2}-\d{2}):([A-Za-z0-9._~-]+):([1-9]\d*)$/;
const HEADLINES_RE = /^headlines=(latest|\d{4}-\d{2}-\d{2})$/;
const MAX_LIMIT = 50;

function adapterError(message, code) {
  return Object.assign(new Error(message), { code });
}

function invalidRef(message = '未知地址') {
  return adapterError(message, 'OBJECT_INVALID_REF');
}

function notFound(message = '未找到新闻') {
  return adapterError(message, 'OBJECT_NOT_FOUND');
}

function validDate(value) {
  if (!DATE_RE.test(value)) return false;
  const ms = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === value;
}

function today() {
  return new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

function tryParse(text) {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function parseText(text) {
  const trimmed = text.trim();
  const direct = tryParse(trimmed);
  if (direct !== undefined) return direct;
  const starts = ['{', '['].map((ch) => trimmed.indexOf(ch)).filter((i) => i >= 0);
  const end = Math.max(trimmed.lastIndexOf('}'), trimmed.lastIndexOf(']'));
  if (!starts.length || end <= Math.min(...starts)) return undefined;
  return tryParse(trimmed.slice(Math.min(...starts), end + 1));
}

function unwrap(value) {
  let current = value;
  if (typeof current === 'string') current = parseText(current) ?? current;
  if (
    current &&
    typeof current === 'object' &&
    !Array.isArray(current) &&
    typeof current.result === 'string'
  ) {
    const parsed = parseText(current.result);
    if (parsed !== undefined) return parsed;
  }
  return current;
}

function textContent(result) {
  return result?.content?.find?.((part) => part.type === 'text')?.text;
}

function payloadOf(result) {
  if (result?.isError) {
    const detail = textContent(result);
    throw adapterError(detail ? `上游工具失败：${detail}` : '上游工具失败', 'UPSTREAM_ERROR');
  }
  if (result?.structuredContent != null) return unwrap(result.structuredContent);
  const text = textContent(result);
  if (typeof text !== 'string' || !text.trim()) {
    throw adapterError('上游返回为空', 'UPSTREAM_ERROR');
  }
  const parsed = unwrap(text);
  if (typeof parsed === 'string') {
    throw adapterError('上游返回了非结构化文本', 'UPSTREAM_ERROR');
  }
  return parsed;
}

async function callTool(ctx, name, args) {
  const result = await ctx.mcp.call(name, args);
  return payloadOf(result);
}

function firstArray(value) {
  if (!value || typeof value !== 'object') return undefined;
  for (const key of ['items', 'news', 'data', 'list', 'results', 'records']) {
    if (Array.isArray(value[key])) return value[key];
  }
  return undefined;
}

function extractRows(payload) {
  if (Array.isArray(payload)) return payload;
  const direct = firstArray(payload);
  if (direct) return direct;
  if (!payload || typeof payload !== 'object') {
    throw adapterError('无法识别上游新闻列表', 'UPSTREAM_ERROR');
  }
  for (const key of ['items', 'news', 'data', 'list', 'results', 'records']) {
    const nested = firstArray(payload[key]);
    if (nested) return nested;
  }
  throw adapterError('无法识别上游新闻列表', 'UPSTREAM_ERROR');
}

function pick(row, keys) {
  for (const key of keys) {
    const value = row[key];
    if (value !== undefined && value !== null && value !== '') return value;
  }
  return undefined;
}

function textOf(value) {
  return value === undefined || value === null ? '' : String(value).trim();
}

function normalizeRow(row, index, fallbackDate) {
  if (!row || typeof row !== 'object' || Array.isArray(row)) {
    throw adapterError('上游新闻记录格式无效', 'UPSTREAM_ERROR');
  }
  const date = textOf(pick(row, ['date', 'crawl_date', 'pub_date'])) || fallbackDate;
  const platform = textOf(
    pick(row, ['platform_id', 'platformId', 'source_id', 'sourceId', 'platform', 'source']),
  );
  const rawRank = Number(pick(row, ['rank', 'position', 'ranking']));
  const rank = Number.isInteger(rawRank) && rawRank > 0 ? rawRank : index + 1;
  const title = textOf(pick(row, ['title', 'name', 'text'])) || '（无标题）';
  if (!validDate(date) || !PLATFORM_RE.test(platform)) {
    throw adapterError('上游新闻记录缺少有效日期或平台标识', 'UPSTREAM_ERROR');
  }
  return {
    date,
    platform,
    rank,
    title,
    url: textOf(pick(row, ['url', 'link', 'mobile_url', 'mobileUrl'])),
  };
}

async function loadRows(ctx, tool, args, fallbackDate) {
  const payload = await callTool(ctx, tool, args);
  return extractRows(payload).map((row, index) => normalizeRow(row, index, fallbackDate));
}

function loadLatest(ctx, limit) {
  return loadRows(ctx, 'get_latest_news', { limit, include_url: true }, today());
}

function loadByDate(ctx, date, limit) {
  return loadRows(ctx, 'get_news_by_date', { date, limit, include_url: true }, date);
}

function newsRef(item) {
  return `${ADAPTER}@news=${item.date}:${item.platform}:${item.rank}`;
}

function newsData(item) {
  return {
    title: item.title,
    url: item.url,
    platform_id: item.platform,
    rank: item.rank,
    date: item.date,
  };
}

function headlinesData(rows, date) {
  const items = rows.slice(0, MAX_LIMIT).map((item) => ({
    ref: newsRef(item),
    text: `${item.title}（${item.platform} #${item.rank}）`,
  }));
  return { type: 'headlines', data: { date, items } };
}

async function resolveNews(ctx, match) {
  const [, date, platform, rankText] = match;
  if (!validDate(date)) throw invalidRef('新闻日期无效');
  const rows = await loadByDate(ctx, date, 100);
  const rank = Number(rankText);
  const item = rows.find((row) => row.platform === platform && row.rank === rank);
  if (!item) throw notFound();
  return {
    type: 'news',
    data: newsData(item),
    links: {
      daily_headlines: {
        ref: `${ADAPTER}@headlines=${item.date}`,
        text: `${item.date} 热点新闻列表`,
      },
    },
  };
}

async function resolveHeadlines(ctx, dateText) {
  const latest = dateText === 'latest';
  const date = latest ? today() : dateText;
  if (!validDate(date)) throw invalidRef('日期无效');
  const rows = latest
    ? await loadLatest(ctx, MAX_LIMIT)
    : await loadByDate(ctx, date, MAX_LIMIT);
  if (!rows.length) throw notFound('该日期暂无新闻');
  const shownDate = latest ? rows[0].date : date;
  return headlinesData(rows, shownDate);
}

export async function resolve(address, _options, ctx) {
  const value = typeof address === 'string' ? address : '';
  const newsMatch = NEWS_RE.exec(value);
  if (newsMatch) return resolveNews(ctx, newsMatch);
  const headlinesMatch = HEADLINES_RE.exec(value);
  if (headlinesMatch) return resolveHeadlines(ctx, headlinesMatch[1]);
  throw invalidRef();
}

function searchText(item) {
  return [item.title, item.platform, `#${item.rank}`, item.date, item.url]
    .filter(Boolean)
    .join(' · ')
    .replace(/\s+/g, ' ');
}

function searchFailure(started, error) {
  return {
    ok: false,
    latencyMs: Date.now() - started,
    error: {
      kind: 'api',
      message: error?.message || '搜索失败',
    },
  };
}

export const engine = {
  id: 'gateway.search:jzoooooon-trendradar-d2744833',
  group: 'gateway.search',
  name: 'jzoooooon-trendradar-d2744833',
  displayName: 'TrendRadar 新闻搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['人工智能', 'DeepSeek', '机器人'],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const keyword = String(query ?? '').trim();
        if (!keyword) {
          return {
            ok: false,
            latencyMs: Date.now() - started,
            error: { kind: 'invalid', message: '查询词不能为空' },
          };
        }
        const limit = Math.min(Math.max(Number(options?.recallLimit) || 10, 1), MAX_LIMIT);
        const rows = await loadRows(
          ctx,
          'search_news',
          { keyword, limit, include_url: true },
          today(),
        );
        const results = rows
          .slice(0, limit)
          .map((item) => ({ ref: newsRef(item), text: searchText(item) }));
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return searchFailure(started, error);
      }
    },
  },
};
