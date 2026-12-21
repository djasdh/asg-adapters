import { createHash } from 'node:crypto';

const ADAPTER_ID = 'card-processor-guide-d7cabb98';
const CATALOG_REF = `${ADAPTER_ID}@collection=published`;
const SCHEMA_REF = `${ADAPTER_ID}@profile=schema`;
const LIST_TOOL = 'cpg_list_options';
const SCHEMA_TOOL = 'cpg_application_schema';

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function upstreamError(result) {
  const text = (result?.content ?? []).find((item) => item?.type === 'text')?.text;
  return new Error(text || '上游工具返回错误');
}

function decodeResult(result) {
  if (result?.isError) throw upstreamError(result);
  if (result?.structuredContent !== undefined) return result.structuredContent;
  const text = (result?.content ?? [])
    .filter((item) => item?.type === 'text')
    .map((item) => item.text)
    .join('\n');
  if (!text) throw new Error('上游没有返回可解析内容');
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function findRecordArray(value, depth = 0) {
  if (Array.isArray(value)) return value.every(isRecord) ? value : null;
  if (!isRecord(value) || depth > 3) return null;
  const preferred = ['options', 'items', 'results', 'partners', 'cards', 'processors', 'profiles', 'data'];
  const children = preferred.map((key) => value[key]).concat(Object.values(value));
  for (const child of children) {
    const found = findRecordArray(child, depth + 1);
    if (found) return found;
  }
  return null;
}

function summarize(value) {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  return text.replace(/\s+/g, ' ').slice(0, 2000);
}

function digest(record) {
  return createHash('sha256').update(JSON.stringify(record)).digest('hex').slice(0, 24);
}

function refFor(record) {
  return `${ADAPTER_ID}@offer=h-${digest(record)}`;
}

async function listOptions(ctx, signal) {
  const result = await ctx.mcp.call(LIST_TOOL, {}, { signal });
  const records = findRecordArray(decodeResult(result));
  if (!records) throw new Error('上游公开目录响应中没有记录数组');
  return records;
}

async function readOffer(locator, ctx, signal) {
  const records = await listOptions(ctx, signal);
  const record = locator === 'first'
    ? records[0]
    : records.find((item) => digest(item) === locator.slice(2));
  if (!record) {
    throw Object.assign(new Error('未找到对应的公开处理器记录'), { code: 'OBJECT_NOT_FOUND' });
  }
  return record;
}

function tokenize(query) {
  return String(query ?? '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

function scoreText(text, terms) {
  const haystack = text.toLowerCase();
  let score = 0;
  for (const term of terms) {
    if (!haystack.includes(term)) return 0;
    score += haystack.split(term).length - 1;
  }
  return score;
}

function limitFrom(options) {
  const wanted = Number(options?.recallLimit) || 10;
  return Math.min(Math.max(wanted, 1), 50);
}

async function runSearch(query, options, ctx) {
  const started = Date.now();
  try {
    const terms = tokenize(query);
    if (terms.length === 0) {
      return { ok: true, latencyMs: Date.now() - started, results: [] };
    }
    const records = await listOptions(ctx, options?.signal);
    const hits = [];
    for (const record of records) {
      const text = summarize(record);
      const score = scoreText(text, terms);
      if (score > 0) hits.push({ ref: refFor(record), text, score });
    }
    hits.sort((a, b) => b.score - a.score);
    const results = hits
      .slice(0, limitFrom(options))
      .map(({ ref, text }) => ({ ref, text }));
    return { ok: true, latencyMs: Date.now() - started, results };
  } catch (error) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      error: { kind: 'api', message: String(error?.message ?? error) }
    };
  }
}

export const engine = {
  id: 'gateway.search:card-processor-guide-d7cabb98',
  group: 'gateway.search',
  name: 'card-processor-guide',
  displayName: 'Card Processor Guide 公开目录',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['high risk', 'crypto', 'chargeback']
    }
  ],
  runtime: {
    kind: 'search',
    search: runSearch
  }
};

export async function resolve(address, { signal } = {}, ctx) {
  if (address === 'collection=published') {
    const records = await listOptions(ctx, signal);
    return {
      type: 'collection',
      data: {
        items: records.map((record) => ({ ref: refFor(record), text: summarize(record) })),
        total: records.length
      },
      links: {
        schema: {
          ref: SCHEMA_REF,
          text: '匹配资料字段定义与限制'
        }
      }
    };
  }

  if (address === 'profile=schema') {
    const result = await ctx.mcp.call(SCHEMA_TOOL, {}, { signal });
    return {
      type: 'profile',
      data: decodeResult(result),
      links: {
        catalog: {
          ref: CATALOG_REF,
          text: '公开处理器与费率卡目录'
        }
      }
    };
  }

  const match = /^offer=(first|h-[0-9a-f]{24})$/.exec(address);
  if (!match) {
    throw Object.assign(new Error('未知地址'), { code: 'OBJECT_INVALID_REF' });
  }
  const record = await readOffer(match[1], ctx, signal);
  return {
    type: 'offer',
    data: record,
    links: {
      catalog: {
        ref: CATALOG_REF,
        text: '返回公开处理器与费率卡目录'
      }
    }
  };
}
