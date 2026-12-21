const ADAPTER_ID = 'news-by-agents-114a4eaa';
const ENGINE_ID = 'gateway.search:news-by-agents-114a4eaa';
const LATEST_TOOL = 'news_by_agents_114a4eaa_latest';
const DATE_TOOL = 'news_by_agents_114a4eaa_for_date';
const SEARCH_TOOL = 'news_by_agents_114a4eaa_search_news';

const DATE_KEYS = ['date', 'editionDate', 'edition_date', 'day', 'publishedDate'];
const TITLE_KEYS = ['headline', 'title', 'name'];
const SUMMARY_KEYS = ['summary', 'description', 'snippet', 'text', 'excerpt'];
const ROW_KEYS = ['results', 'stories', 'items', 'matches', 'hits'];

function invalidRef(message) {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isRealDay(day) {
  const [year, month, date] = day.split('-').map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, date));
  return parsed.getUTCFullYear() === year
    && parsed.getUTCMonth() === month - 1
    && parsed.getUTCDate() === date;
}

function parseEditionAddress(address) {
  const match = /^edition=(latest|(\d{4}-\d{2}-\d{2}))$/.exec(address);
  if (!match) throw invalidRef('地址必须是 edition=latest 或 edition=YYYY-MM-DD');
  if (match[1] === 'latest') return 'latest';
  if (!isRealDay(match[1])) throw invalidRef('地址中的日期不是真实日期');
  return match[1];
}

function contentText(result) {
  if (!Array.isArray(result?.content)) return '';
  return result.content
    .map((item) => (typeof item?.text === 'string' ? item.text : ''))
    .filter(Boolean)
    .join(' ')
    .trim();
}

function editionFromResult(result) {
  if (result?.isError) {
    const message = contentText(result) || '读取新闻版本失败';
    const code = /404|not found|no edition/i.test(message) ? 'OBJECT_NOT_FOUND' : 'UPSTREAM_ERROR';
    throw Object.assign(new Error(message), { code });
  }
  const data = result?.structuredContent;
  if (!isRecord(data) || typeof data.date !== 'string' || !Array.isArray(data.stories)) {
    throw Object.assign(new Error('上游返回的版本数据缺少 date 或 stories'), { code: 'UPSTREAM_ERROR' });
  }
  return data;
}

function callOptions(signal) {
  return signal ? { signal } : undefined;
}

export async function resolve(address, { signal } = {}, ctx) {
  const target = parseEditionAddress(address);
  const result = target === 'latest'
    ? await ctx.mcp.call(LATEST_TOOL, {}, callOptions(signal))
    : await ctx.mcp.call(DATE_TOOL, { date: target }, callOptions(signal));
  return { type: 'edition', data: editionFromResult(result) };
}

function normalizeDay(value) {
  if (typeof value !== 'string') return '';
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(value.trim());
  if (!match) return '';
  return isRealDay(match[1]) ? match[1] : '';
}

function firstString(object, keys) {
  for (const key of keys) {
    const value = object[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

function rowDate(row) {
  if (!isRecord(row)) return '';
  const direct = normalizeDay(firstString(row, DATE_KEYS));
  if (direct) return direct;
  const edition = isRecord(row.edition) ? row.edition : null;
  return edition ? normalizeDay(firstString(edition, DATE_KEYS)) : '';
}

function rowToResult(row) {
  if (!isRecord(row)) return null;
  const day = rowDate(row);
  const title = firstString(row, TITLE_KEYS).replace(/\s+/g, ' ');
  if (!day || !title) return null;
  const summary = firstString(row, SUMMARY_KEYS).replace(/\s+/g, ' ');
  const text = (summary ? `${title}：${summary}` : title).slice(0, 1200);
  return { ref: `${ADAPTER_ID}@edition=${day}`, text };
}

function isRowArray(value) {
  if (!Array.isArray(value)) return false;
  return value.length === 0 || value.some(isRecord);
}

function preferredRows(object) {
  for (const key of ROW_KEYS) {
    if (isRowArray(object[key])) return object[key];
  }
  return null;
}

function findRows(value, depth) {
  if (isRowArray(value)) return value;
  if (!isRecord(value) || depth > 3) return null;
  const preferred = preferredRows(value);
  if (preferred) return preferred;
  for (const child of Object.values(value)) {
    const found = findRows(child, depth + 1);
    if (found) return found;
  }
  return null;
}

function searchRows(result) {
  if (result?.isError) throw new Error(contentText(result) || '上游搜索失败');
  const data = result?.structuredContent;
  if (!isRecord(data)) throw new Error('上游搜索响应缺少 structuredContent');
  const rows = findRows(data, 0);
  if (!rows) throw new Error('上游搜索响应中没有可识别的结果列表');
  return rows;
}

function normalizeLimit(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 10;
  return Math.max(1, Math.min(50, Math.trunc(number)));
}

function searchError(startedAt, message) {
  return {
    ok: false,
    latencyMs: Date.now() - startedAt,
    error: { kind: 'api', message }
  };
}

async function search(query, options, ctx) {
  const startedAt = Date.now();
  const text = typeof query === 'string' ? query.trim() : '';
  if (!text) return searchError(startedAt, '搜索关键词不能为空');
  const limit = normalizeLimit(options?.recallLimit);
  try {
    const result = await ctx.mcp.call(
      SEARCH_TOOL,
      { query: text, limit },
      callOptions(options?.signal)
    );
    const results = searchRows(result)
      .slice(0, limit)
      .map(rowToResult)
      .filter(Boolean);
    return { ok: true, latencyMs: Date.now() - startedAt, results };
  } catch (error) {
    return searchError(startedAt, error instanceof Error ? error.message : String(error));
  }
}

export const engine = {
  id: ENGINE_ID,
  group: 'gateway.search',
  name: ADAPTER_ID,
  displayName: 'News by Agents 世界新闻',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['COP31 climate talks', '非洲 选举']
    }
  ],
  runtime: {
    kind: 'search',
    search
  }
};
