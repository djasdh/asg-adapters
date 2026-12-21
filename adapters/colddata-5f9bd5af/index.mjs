const ADAPTER_ID = 'colddata-5f9bd5af';

const TOOLS = Object.freeze({
  list: 'colddata_5f9bd5af_list_datasets',
  preview: 'colddata_5f9bd5af_preview_dataset',
});

const DATASET_CODES = Object.freeze([
  'pricing',
  'llm',
  'scraping',
  'database',
  'banks',
  'jobs',
  'leasing',
  'models',
  'global',
  'training',
  'awards',
  'radar',
  'eval',
]);

const CODE_SET = new Set(DATASET_CODES);
const CODE_KEYS = ['code', 'dataset', 'dataset_code', 'slug', 'id'];
const SUMMARY_KEYS = [
  'title',
  'name',
  'description',
  'summary',
  'rows',
  'row_count',
  'price_usd',
  'price',
];

function fail(message, code) {
  throw Object.assign(new Error(message), { code });
}

function contentText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  return content
    .filter(part => part && part.type === 'text' && typeof part.text === 'string')
    .map(part => part.text)
    .join('\n')
    .trim();
}

function errorText(result) {
  return contentText(result).replace(/\s+/g, ' ').slice(0, 300);
}

function decode(result, label) {
  if (!result || typeof result !== 'object') {
    fail(`${label}未返回结果`, 'OBJECT_UPSTREAM_ERROR');
  }
  if (result.isError) {
    const detail = errorText(result);
    fail(`${label}失败${detail ? `：${detail}` : ''}`, 'OBJECT_UPSTREAM_ERROR');
  }
  if (result.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }
  const text = contentText(result);
  if (!text) fail(`${label}返回空内容`, 'OBJECT_UPSTREAM_ERROR');
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function ensurePayload(value, label) {
  if (value === undefined || value === null) fail(`${label}返回空数据`, 'OBJECT_UPSTREAM_ERROR');
  if (typeof value === 'string' && !value.trim()) fail(`${label}返回空内容`, 'OBJECT_UPSTREAM_ERROR');
  if (typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 0) {
    fail(`${label}返回空对象`, 'OBJECT_UPSTREAM_ERROR');
  }
  return value;
}

function callUpstream(ctx, tool, args, signal) {
  return signal ? ctx.mcp.call(tool, args, { signal }) : ctx.mcp.call(tool, args);
}

async function fetchCatalog(ctx, signal) {
  const result = await callUpstream(ctx, TOOLS.list, {}, signal);
  return ensurePayload(decode(result, '读取数据集目录'), '读取数据集目录');
}

async function fetchPreview(code, ctx, signal) {
  const label = `读取数据集 ${code}`;
  const result = await callUpstream(ctx, TOOLS.preview, { code }, signal);
  return ensurePayload(decode(result, label), label);
}

function entryCode(entry) {
  for (const key of CODE_KEYS) {
    const value = entry[key];
    if (typeof value === 'string' && CODE_SET.has(value)) return value;
  }
  return null;
}

function collectEntries(node, found, seen) {
  if (!node || typeof node !== 'object' || seen.has(node)) return;
  seen.add(node);
  if (Array.isArray(node)) {
    for (const item of node) collectEntries(item, found, seen);
    return;
  }
  const code = entryCode(node);
  if (code) found.set(code, node);
  for (const value of Object.values(node)) collectEntries(value, found, seen);
}

function extractEntries(data) {
  const found = new Map();
  collectEntries(data, found, new WeakSet());
  return found;
}

function scalar(value) {
  if (typeof value === 'string') return value.replace(/\s+/g, ' ').trim();
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return '';
}

function summarize(entry, fallback) {
  if (!entry) return fallback;
  const parts = [];
  for (const key of SUMMARY_KEYS) {
    const part = scalar(entry[key]);
    if (part && !parts.includes(part)) parts.push(part);
  }
  return parts.length ? `${fallback} — ${parts.join(' · ')}` : fallback;
}

function catalogItems(data) {
  const entries = extractEntries(data);
  return DATASET_CODES.map(code => ({
    ref: `${ADAPTER_ID}@dataset=${code}`,
    text: summarize(entries.get(code), `dataset=${code}`),
  }));
}

function parseAddress(address) {
  if (typeof address !== 'string') fail('未知地址', 'OBJECT_INVALID_REF');
  if (address === 'datasets=all') return { kind: 'collection' };
  const match = /^dataset=([a-z0-9_]+)$/.exec(address);
  if (!match || !CODE_SET.has(match[1])) fail(`未知地址：${address}`, 'OBJECT_INVALID_REF');
  return { kind: 'dataset', code: match[1] };
}

export async function resolve(address, { signal } = {}, ctx) {
  const target = parseAddress(address);
  if (target.kind === 'collection') {
    const data = await fetchCatalog(ctx, signal);
    return { type: 'collection', data: { items: catalogItems(data) } };
  }
  const data = await fetchPreview(target.code, ctx, signal);
  return {
    type: 'dataset',
    data,
    links: {
      catalog: {
        ref: `${ADAPTER_ID}@datasets=all`,
        text: 'ColdData 数据集目录',
      },
    },
  };
}

function queryTerms(query) {
  return String(query ?? '')
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
}

function matches(haystack, terms) {
  return terms.length > 0 && terms.every(term => haystack.includes(term));
}

function recallLimit(options) {
  const value = Number(options?.recallLimit);
  if (!Number.isFinite(value) || value <= 0) return 20;
  return Math.min(Math.floor(value), 50);
}

function toSearchResult(code, entry) {
  const text = summarize(entry, `ColdData 数据集 ${code}`).replace(/\s+/g, ' ');
  return {
    ref: `${ADAPTER_ID}@dataset=${code}`,
    text,
    haystack: `${code} ${text}`.toLowerCase(),
  };
}

export const engine = {
  id: 'gateway.search:colddata-5f9bd5af',
  group: 'gateway.search',
  name: 'colddata-5f9bd5af',
  displayName: 'ColdData 数据集',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['pricing', 'database', 'llm'],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const startedAt = Date.now();
      try {
        const terms = queryTerms(query);
        if (terms.length === 0) {
          return { ok: true, latencyMs: Date.now() - startedAt, results: [] };
        }
        const data = await fetchCatalog(ctx, options?.signal);
        const entries = extractEntries(data);
        const matched = DATASET_CODES
          .map(code => toSearchResult(code, entries.get(code)))
          .filter(item => matches(item.haystack, terms))
          .slice(0, recallLimit(options));
        return {
          ok: true,
          latencyMs: Date.now() - startedAt,
          results: matched.map(({ ref, text }) => ({ ref, text })),
        };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - startedAt,
          error: {
            kind: 'api',
            message: String(error?.message ?? error).replace(/\s+/g, ' '),
          },
        };
      }
    },
  },
};
