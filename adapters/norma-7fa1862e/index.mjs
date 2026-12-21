const ADAPTER_ID = 'norma-7fa1862e';

const SRC = {
  search: 'norma7fa_search',
  readNode: 'norma7fa_read_node',
  verify: 'norma7fa_verify',
};

const ARG_KEYS = [
  'node', 'node_id', 'nodeId', 'node_ref', 'ref', 'address', 'id', 'urn',
  'act', 'act_id', 'actId', 'code', 'article', 'part', 'point', 'subpoint',
  'appendix', 'paragraph', 'date', 'edition_date',
];

export const engine = {
  id: 'gateway.search:norma',
  group: 'gateway.search',
  name: 'norma',
  displayName: 'Norma MCP 俄罗斯法律',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: [
        'снижение неустойки по договору поставки',
        'статья 196 ГК РФ редакция на 2024-01-01',
        'увольнение за прогул Трудовой кодекс',
      ],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const results = await runSearch(query, options, ctx);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (e) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: messageOf(e) },
        };
      }
    },
  },
};

export async function resolve(address, { signal }, ctx) {
  try {
    const target = parseAddress(address);
    const source = target.type === 'law' ? SRC.readNode : SRC.verify;
    const data = await callTool(ctx, source, target.args, signal);
    return { type: target.type, data: requireData(data) };
  } catch (e) {
    throw normalizeResolveError(e);
  }
}

async function runSearch(query, options, ctx) {
  const q = String(query ?? '').trim();
  if (!q) throw new Error('查询不能为空');
  const data = await callTool(ctx, SRC.search, { query: q }, options?.signal);
  const items = extractItems(data);
  const limit = positiveLimit(options?.recallLimit);
  const results = [];
  for (const item of items) {
    if (results.length >= limit) break;
    const result = toSearchResult(item);
    if (result) results.push(result);
  }
  return results;
}

function positiveLimit(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return 10;
  return Math.min(Math.floor(n), 50);
}

function extractItems(data) {
  if (Array.isArray(data)) return data;
  if (!data || typeof data !== 'object') return [];
  for (const key of ['results', 'items', 'hits', 'norms', 'documents', 'data', 'list']) {
    if (Array.isArray(data[key])) return data[key];
  }
  return [];
}

function toSearchResult(item) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
  const args = pickArgs(item);
  if (!args) return null;
  const query = new URLSearchParams(args).toString();
  if (!query) return null;
  return {
    ref: `${ADAPTER_ID}@law=${query}`,
    text: oneLine(candidateText(item)),
  };
}

function pickArgs(item) {
  const source =
    item.args && typeof item.args === 'object' && !Array.isArray(item.args)
      ? item.args
      : item;
  const args = {};
  for (const key of ARG_KEYS) {
    const value = source[key];
    if (isScalar(value)) args[key] = String(value);
  }
  return Object.keys(args).length > 0 ? args : null;
}

function isScalar(value) {
  return (
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean'
  );
}

function candidateText(item) {
  const keys = ['title', 'name', 'heading', 'snippet', 'summary', 'text', 'excerpt', 'description'];
  const parts = [];
  for (const key of keys) {
    const value = typeof item[key] === 'string' ? item[key].trim() : '';
    if (value && !parts.includes(value)) parts.push(value);
  }
  if (parts.length > 0) return parts.join(' — ');
  return JSON.stringify(item).slice(0, 500);
}

function oneLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim() || 'Norma 法律检索结果';
}

function parseAddress(address) {
  const match = /^(law|citation)=(.+)$/s.exec(String(address ?? ''));
  if (!match) throw refError('地址格式无效');
  const params = new URLSearchParams(match[2]);
  const args = {};
  for (const [key, value] of params) {
    if (value !== '') args[key] = value;
  }
  if (Object.keys(args).length === 0) throw refError('地址缺少参数');
  if (match[1] === 'citation' && !args.text) throw refError('citation 地址缺少 text');
  return { type: match[1], args };
}

async function callTool(ctx, source, args, signal) {
  const response = signal
    ? await ctx.mcp.call(source, args, { signal })
    : await ctx.mcp.call(source, args);
  return unwrap(response);
}

function unwrap(response) {
  if (!response) throw new Error('上游无响应');
  if (response.isError) throw new Error(errorText(response) || '上游工具返回错误');
  if (response.structuredContent != null) return response.structuredContent;
  const texts = textBlocks(response);
  for (const text of texts) {
    const parsed = tryJson(text);
    if (parsed !== undefined) return parsed;
  }
  if (texts.length > 0) return { text: texts.join('\n') };
  return null;
}

function textBlocks(response) {
  if (!Array.isArray(response?.content)) return [];
  return response.content
    .filter((block) => block && typeof block.text === 'string')
    .map((block) => block.text);
}

function tryJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function errorText(response) {
  const texts = textBlocks(response);
  if (texts.length > 0) return texts.join(' ').replace(/\s+/g, ' ').trim();
  if (response.structuredContent != null) {
    return JSON.stringify(response.structuredContent).slice(0, 500);
  }
  return '';
}

function requireData(data) {
  if (data == null) throw notFoundError();
  if (typeof data === 'object' && !Array.isArray(data) && Object.keys(data).length === 0) {
    throw notFoundError();
  }
  return data;
}

function normalizeResolveError(e) {
  if (e && typeof e.code === 'string' && e.code.startsWith('OBJECT_')) return e;
  const message = messageOf(e);
  const code = isAuthMessage(message) ? 'OBJECT_AUTH_REQUIRED' : 'OBJECT_UPSTREAM_ERROR';
  return Object.assign(new Error(message), { code });
}

function refError(message) {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function notFoundError() {
  return Object.assign(new Error('未找到指定对象'), { code: 'OBJECT_NOT_FOUND' });
}

function isAuthMessage(message) {
  return /unauthori[sz]ed|oauth|authentication|access denied|forbidden|401|403|token|login|sign.?in|подписк|авториз|войд/i.test(
    String(message ?? '')
  );
}

function messageOf(e) {
  if (e && typeof e.message === 'string' && e.message) return e.message;
  return String(e ?? '未知错误');
}
