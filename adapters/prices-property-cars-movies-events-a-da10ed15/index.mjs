const ADAPTER_ID = 'prices-property-cars-movies-events-a-da10ed15';

const FEEDS = Object.freeze({
  movie: { source: 'bibian_allocine_movies', label: 'AlloCiné 电影' },
  event: { source: 'bibian_billetreduc_events', label: 'BilletReduc 演出' },
  price: { source: 'bibian_woolworths_products', label: 'Woolworths 商品价格' },
  book: { source: 'bibian_casadellibro_books', label: 'Casa del Libro 图书' },
  trend: { source: 'bibian_google_trends', label: 'Google Trends 趋势' }
});

const SEARCH_TYPES = ['movie', 'event', 'book', 'price'];
const RECORD_KEYS = ['items', 'datasetItems', 'results', 'records', 'rows'];

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function upstreamError(result) {
  const text = (result?.content ?? [])
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join(' ')
    .trim();
  const message = text ? text.slice(0, 500) : '上游工具返回错误';
  const auth = /auth|token|unauthori[sz]ed|forbidden|\b401\b|\b403\b/i.test(message);
  return fail(auth ? 'OBJECT_AUTH_REQUIRED' : 'OBJECT_UNAVAILABLE', message);
}

function parseText(texts) {
  const raw = texts.join('\n').trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '');
  try {
    return JSON.parse(raw);
  } catch {
    const lines = raw.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    if (lines.length > 1) {
      try {
        return lines.map((line) => JSON.parse(line));
      } catch {
        // 继续抛出统一的不可解析错误。
      }
    }
    throw fail('OBJECT_UNAVAILABLE', '上游返回内容不是合法 JSON');
  }
}

function payloadOf(result) {
  if (result?.structuredContent !== undefined) return result.structuredContent;
  const texts = (result?.content ?? [])
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text);
  if (!texts.length) throw fail('OBJECT_UNAVAILABLE', '上游未返回可解析内容');
  return parseText(texts);
}

function recordsOf(payload) {
  const holders = [payload, payload?.data, payload?.output];
  for (const holder of holders) {
    if (Array.isArray(holder)) return holder;
    if (!holder || typeof holder !== 'object') continue;
    for (const key of RECORD_KEYS) {
      if (Array.isArray(holder[key])) return holder[key];
    }
  }
  return [];
}

function isRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

async function loadFeed(source, ctx) {
  const result = await ctx.mcp.call(source, {});
  if (result?.isError) throw upstreamError(result);
  const rows = recordsOf(payloadOf(result)).filter(isRecord);
  if (!rows.length) throw fail('OBJECT_NOT_FOUND', '上游未返回任何可用记录');
  return rows;
}

export async function resolve(address, options, ctx) {
  const match = /^([a-z]+)=default&i=(\d+)$/.exec(String(address));
  if (!match || !FEEDS[match[1]]) {
    throw fail('OBJECT_INVALID_REF', '未知地址，应为 <类型>=default&i=<非负整数>');
  }
  const type = match[1];
  const index = Number(match[2]);
  const rows = await loadFeed(FEEDS[type].source, ctx);
  if (index >= rows.length) throw fail('OBJECT_NOT_FOUND', '该默认列表中没有对应序号的记录');
  return { type, data: rows[index] };
}

function fold(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function termsOf(query) {
  return [...new Set(fold(query).split(/\s+/).filter(Boolean))];
}

function resultText(label, raw) {
  const compact = raw.replace(/\s+/g, ' ').trim().slice(0, 320);
  return `${label}：${compact}`;
}

function collectMatches(rows, type, terms, limit, output) {
  for (let index = 0; index < rows.length && output.length < limit; index += 1) {
    const raw = JSON.stringify(rows[index]) ?? '';
    const haystack = fold(raw);
    if (!terms.every((term) => haystack.includes(term))) continue;
    output.push({
      ref: `${ADAPTER_ID}@${type}=default&i=${index}`,
      text: resultText(FEEDS[type].label, raw)
    });
  }
}

function searchFailure(started, message) {
  return {
    ok: false,
    latencyMs: Date.now() - started,
    error: { kind: 'api', message }
  };
}

export const engine = {
  id: 'gateway.search:prices-property-cars-movies-events-a-da10ed15',
  group: 'gateway.search',
  name: 'bibian-market-default-feeds',
  displayName: 'bibian 默认榜单筛选',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: ['concert', 'roman', 'milk']
  }],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      const terms = termsOf(query);
      if (!terms.length) return searchFailure(started, '查询不能为空');
      const limit = Math.min(20, Math.max(1, Number(options?.recallLimit) || 8));
      const settled = await Promise.allSettled(
        SEARCH_TYPES.map((type) => loadFeed(FEEDS[type].source, ctx))
      );
      const results = [];
      let failed = 0;
      settled.forEach((entry, index) => {
        const type = SEARCH_TYPES[index];
        if (entry.status === 'rejected') {
          failed += 1;
          return;
        }
        collectMatches(entry.value, type, terms, limit, results);
      });
      if (!results.length && failed === settled.length) {
        return searchFailure(started, '所有上游数据源均读取失败');
      }
      return { ok: true, latencyMs: Date.now() - started, results };
    }
  }
};
