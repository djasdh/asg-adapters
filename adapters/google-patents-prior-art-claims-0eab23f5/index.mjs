const ADAPTER_ID = 'google-patents-prior-art-claims-0eab23f5';
const PATENT_ADDRESS = /^patent=([^=]+)$/;
const PUBLICATION_NUMBER = /^[A-Z]{2}\d{4,}[A-Z]\d?$/;
const NUMBER_KEYS = [
  'patentNumber',
  'publicationNumber',
  'publication_number',
  'number',
  'patent',
  'id',
];
const SEARCH_TOOL = 'gp_patents_search';
const LOOKUP_TOOL = 'gp_patents_lookup';

function fail(message, code) {
  return Object.assign(new Error(message), code ? { code } : {});
}

function clean(value) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

function normalizeNumber(value) {
  if (typeof value !== 'string') return null;
  const normalized = value.trim().toUpperCase().replace(/[\s,\-/]/g, '');
  return PUBLICATION_NUMBER.test(normalized) ? normalized : null;
}

function parseAddressNumber(address) {
  const match = PATENT_ADDRESS.exec(typeof address === 'string' ? address : '');
  if (!match) throw fail('未知地址，应为 patent=<公开号>', 'OBJECT_INVALID_REF');
  const number = normalizeNumber(match[1]);
  if (!number) throw fail('专利公开号格式无效', 'OBJECT_INVALID_REF');
  return number;
}

function textOf(result) {
  if (!result || !Array.isArray(result.content)) return '';
  return result.content
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
}

function errorText(result) {
  const fromContent = textOf(result);
  if (fromContent) return fromContent.slice(0, 500);
  if (result && typeof result.message === 'string') return result.message.slice(0, 500);
  return '';
}

function authLike(message) {
  return /unauthor|forbidden|401|403|token|credential|api[ _-]?key|payment|credit|billing|subscription/i.test(message);
}

function mapCallError(error) {
  const message = clean(error && error.message).slice(0, 500) || '未知错误';
  if (authLike(message)) return fail(`需要有效的 Apify 凭据：${message}`, 'OBJECT_AUTH_REQUIRED');
  return fail(`上游调用失败：${message}`, 'OBJECT_UPSTREAM');
}

async function callUpstream(ctx, tool, args) {
  let result;
  try {
    result = await ctx.mcp.call(tool, args);
  } catch (error) {
    throw mapCallError(error);
  }
  if (!result || result.isError) {
    const message = errorText(result) || '未知错误';
    if (authLike(message)) throw fail(`需要有效的 Apify 凭据：${message}`, 'OBJECT_AUTH_REQUIRED');
    throw fail(`上游返回错误：${message}`, 'OBJECT_UPSTREAM');
  }
  return result;
}

function parsePayload(result) {
  const structured = result.structuredContent;
  if (structured !== undefined && structured !== null && typeof structured === 'object') return structured;
  const text = textOf(result);
  if (!text) throw fail('上游未返回数据', 'OBJECT_UPSTREAM');
  try {
    return JSON.parse(text);
  } catch {
    throw fail('上游返回了无法解析的内容', 'OBJECT_UPSTREAM');
  }
}

function recordsOf(data) {
  if (Array.isArray(data)) return data;
  if (!data || typeof data !== 'object') return [];
  for (const key of ['patents', 'results', 'items']) {
    if (Array.isArray(data[key])) return data[key];
  }
  if (data.data && typeof data.data === 'object') return recordsOf(data.data);
  return [data];
}

function recordNumber(record) {
  if (!record || typeof record !== 'object') return null;
  for (const key of NUMBER_KEYS) {
    const number = normalizeNumber(record[key]);
    if (number) return number;
  }
  for (const value of Object.values(record)) {
    const number = normalizeNumber(value);
    if (number) return number;
  }
  return null;
}

function joinText(value) {
  if (Array.isArray(value)) {
    return value
      .map((item) => (typeof item === 'string' ? item : clean(item && item.name)))
      .filter(Boolean)
      .join(', ');
  }
  return clean(value);
}

function summarize(record, number) {
  const title = clean(record.title ?? record.patentTitle);
  const assignee = joinText(record.assignees ?? record.assignee);
  const abstract = clean(record.abstract ?? record.abstractText ?? record.snippet);
  return [number, title, assignee, abstract].filter(Boolean).join(' | ').slice(0, 1200);
}

function normalizeLimit(value) {
  return Number.isInteger(value) && value > 0 ? Math.min(value, 50) : 10;
}

function searchResults(data, limit) {
  const results = [];
  const seen = new Set();
  for (const record of recordsOf(data)) {
    if (results.length >= limit) break;
    const number = record && typeof record === 'object' ? recordNumber(record) : null;
    if (!number || seen.has(number)) continue;
    seen.add(number);
    results.push({ ref: `${ADAPTER_ID}@patent=${number}`, text: summarize(record, number) });
  }
  return results;
}

export async function resolve(address, { signal, version }, ctx) {
  void signal;
  void version;
  const number = parseAddressNumber(address);
  const result = await callUpstream(ctx, LOOKUP_TOOL, { patentNumbers: [number] });
  const records = recordsOf(parsePayload(result));
  const record = records.find((item) => recordNumber(item) === number);
  if (!record) throw fail(`未找到专利 ${number}`, 'OBJECT_NOT_FOUND');
  return { type: 'patent', data: record };
}

export const engine = {
  id: 'gateway.search:google-patents-prior-art-claims-0eab23f5',
  group: 'gateway.search',
  name: ADAPTER_ID,
  displayName: 'Google Patents 现有技术检索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: [
        'solid state battery electrolyte',
        'CRISPR gene editing',
        'transformer attention',
      ],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const text = clean(query).slice(0, 2000);
        if (!text) {
          return {
            ok: false,
            latencyMs: Date.now() - started,
            error: { kind: 'api', message: '查询不能为空' },
          };
        }
        const result = await callUpstream(ctx, SEARCH_TOOL, { query: text });
        const results = searchResults(parsePayload(result), normalizeLimit(options && options.recallLimit));
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: {
            kind: error && error.code === 'OBJECT_AUTH_REQUIRED' ? 'auth' : 'api',
            message: (error && error.message) || '搜索失败',
          },
        };
      }
    },
  },
};
