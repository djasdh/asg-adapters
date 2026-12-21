const ADAPTER_ID = 'chris-pereira-china-business-expert-252c5a18';
const REF_PREFIX = `${ADAPTER_ID}@`;
const PROFILE_ID = 'chris-pereira';
const MAX_INDEX = 49;
const MAX_QUERY = 200;

function refError(code, message) {
  return Object.assign(new Error(message), { code });
}

function normalizeQuery(value) {
  return String(value ?? '').trim().slice(0, MAX_QUERY);
}

function oneLine(value, max = 600) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

function clampLimit(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 10;
  return Math.max(1, Math.min(50, Math.floor(n)));
}

function parseCall(res) {
  if (res?.isError) {
    const message = oneLine(res.content?.[0]?.text, 300);
    throw refError('OBJECT_UPSTREAM_ERROR', message || '上游读取失败');
  }
  if (res?.structuredContent != null) return res.structuredContent;
  const text = res?.content?.find?.((part) => part.type === 'text')?.text;
  if (!text) throw new Error('上游响应为空');
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('上游响应不是有效 JSON');
  }
}

async function callUpstream(ctx, tool, args) {
  const res = await ctx.mcp.call(tool, args);
  return parseCall(res);
}

function rankedRef(type, query, index) {
  return `${REF_PREFIX}${type}=${encodeURIComponent(query)}:${index}`;
}

function toolFor(type) {
  return type === 'quote' ? 'search_quotes' : 'search_coverage';
}

function parseRankedKey(key) {
  const colon = key.lastIndexOf(':');
  if (colon < 0) throw refError('OBJECT_INVALID_REF', '地址缺少序号');
  const indexText = key.slice(colon + 1);
  if (!/^(0|[1-9]\d?)$/.test(indexText)) throw refError('OBJECT_INVALID_REF', '序号无效');
  const index = Number(indexText);
  if (index > MAX_INDEX) throw refError('OBJECT_INVALID_REF', '序号超出范围');
  let decoded;
  try {
    decoded = decodeURIComponent(key.slice(0, colon));
  } catch {
    throw refError('OBJECT_INVALID_REF', '查询词编码无效');
  }
  return { query: normalizeQuery(decoded), index };
}

async function resolveProfile(key, ctx) {
  if (key !== PROFILE_ID) throw refError('OBJECT_NOT_FOUND', '未知人物');
  const data = await callUpstream(ctx, 'get_profile', {});
  return { type: 'profile', data };
}

async function resolveRanked(type, key, ctx) {
  const { query, index } = parseRankedKey(key);
  const doc = await callUpstream(ctx, toolFor(type), { query, limit: index + 1 });
  const list = type === 'quote' ? doc?.quotes : doc?.coverage;
  if (!Array.isArray(list)) throw new Error('上游响应缺少结果列表');
  const item = list[index];
  if (!item) throw refError('OBJECT_NOT_FOUND', '未找到对应记录');
  return { type, data: { ...item, ref: rankedRef(type, query, index) } };
}

export async function resolve(address, { signal, version }, ctx) {
  const match = /^(profile|quote|coverage)=(.+)$/.exec(address);
  if (!match) throw refError('OBJECT_INVALID_REF', '未知地址');
  const type = match[1];
  const key = match[2];
  if (type === 'profile') return resolveProfile(key, ctx);
  return resolveRanked(type, key, ctx);
}

function quoteText(item) {
  const body = oneLine(item?.text || item?.original_chinese || '', 500);
  return oneLine(
    ['[引语]', body, oneLine(item?.date, 80), oneLine(item?.outlet, 120), oneLine(item?.source_url, 300)]
      .filter(Boolean)
      .join(' · '),
    900,
  );
}

function coverageText(item) {
  return oneLine(
    ['[报道]', oneLine(item?.title, 220), oneLine(item?.outlet, 120), oneLine(item?.date, 80), oneLine(item?.summary, 400)]
      .filter(Boolean)
      .join(' · '),
    900,
  );
}

function readList(doc, key) {
  const list = doc?.[key];
  if (!Array.isArray(list)) throw new Error(`上游响应缺少 ${key} 列表`);
  return list;
}

function interleave(first, second) {
  const out = [];
  const total = Math.max(first.length, second.length);
  for (let i = 0; i < total; i += 1) {
    if (i < first.length) out.push(first[i]);
    if (i < second.length) out.push(second[i]);
  }
  return out;
}

function buildResults(query, quoteDoc, coverageDoc) {
  const quotes = readList(quoteDoc, 'quotes').map((item, index) => ({
    ref: rankedRef('quote', query, index),
    text: quoteText(item),
  }));
  const coverage = readList(coverageDoc, 'coverage').map((item, index) => ({
    ref: rankedRef('coverage', query, index),
    text: coverageText(item),
  }));
  return interleave(quotes, coverage);
}

function errorText(error) {
  return oneLine(error?.message || error || '未知错误', 500) || '未知错误';
}

export const engine = {
  id: 'gateway.search:chris-pereira-china-business-expert-252c5a18',
  group: 'gateway.search',
  name: 'chris-pereira-china-business-expert-252c5a18',
  displayName: 'Chris Pereira 引语与媒体报道',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: false,
      examples: ['trust', 'tariffs', 'Shenzhen', 'Financial Times'],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const normalized = normalizeQuery(query);
        const limit = clampLimit(options?.recallLimit);
        const [quoteDoc, coverageDoc] = await Promise.all([
          callUpstream(ctx, 'search_quotes', { query: normalized, limit }),
          callUpstream(ctx, 'search_coverage', { query: normalized, limit }),
        ]);
        const results = buildResults(normalized, quoteDoc, coverageDoc).slice(0, limit);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: errorText(error) },
        };
      }
    },
  },
};
