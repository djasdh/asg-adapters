const ADAPTER = 'safety-65f534ed';
const MAX_ITEMS = 100;
const MAX_QUERY = 500;

const SINGLETONS = {
  guide: { id: 'default', tool: 'safety_guide' },
  contract: { id: 'default', tool: 'safety_contract' },
  kit_catalog: { id: 'all', tool: 'safety_kit' },
};

function coded(code, message) {
  return Object.assign(new Error(message), { code });
}

function textOf(result) {
  if (!Array.isArray(result?.content)) return '';
  return result.content
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
}

function resultData(result) {
  if (result?.isError) {
    throw coded('OBJECT_UPSTREAM_ERROR', textOf(result) || 'Safety 文档服务返回错误');
  }
  if (result && result.structuredContent != null) return result.structuredContent;
  const text = textOf(result);
  if (!text) throw coded('OBJECT_NOT_FOUND', 'Safety 文档服务未返回内容');
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

async function callData(ctx, tool, args) {
  return resultData(await ctx.mcp.call(tool, args));
}

function oneLine(value) {
  return value.replace(/\s+/g, ' ').trim();
}

function rawText(value) {
  if (typeof value === 'string') return value;
  if (value == null) return '';
  if (Array.isArray(value)) return value.map(rawText).join('\n');
  return typeof value.text === 'string' ? value.text : JSON.stringify(value);
}

function nestedItems(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  for (const key of ['results', 'items', 'matches', 'hits']) {
    if (Array.isArray(raw[key])) return raw[key];
  }
  return null;
}

function limitOf(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return MAX_ITEMS;
  return Math.min(Math.floor(n), MAX_ITEMS);
}

function candidates(raw, limit) {
  const cap = limitOf(limit);
  const nested = nestedItems(raw);
  const source = Array.isArray(raw) ? raw : nested ?? rawText(raw).split(/\r?\n/);
  const out = [];
  for (const entry of source) {
    const line = oneLine(rawText(entry));
    if (line) out.push(line);
    if (out.length >= cap) break;
  }
  return out;
}

function encodeQuery(query) {
  if (!query || query.length > MAX_QUERY) {
    throw coded('OBJECT_INVALID_REF', '搜索词长度必须在 1 到 500 之间');
  }
  return Buffer.from(query, 'utf8').toString('base64url');
}

function decodeQuery(token) {
  const query = Buffer.from(token, 'base64url').toString('utf8');
  if (!query || encodeQuery(query) !== token) {
    throw coded('OBJECT_INVALID_REF', '搜索引用无效');
  }
  return query;
}

async function searchItems(query, ctx, limit) {
  const raw = await callData(ctx, 'safety_search', { query });
  return candidates(raw, limit);
}

async function resolveSearch(token, index, ctx) {
  const query = decodeQuery(token);
  if (!Number.isSafeInteger(index) || index < 0 || index >= MAX_ITEMS) {
    throw coded('OBJECT_INVALID_REF', '搜索引用序号无效');
  }
  const items = await searchItems(query, ctx, MAX_ITEMS);
  if (index >= items.length) throw coded('OBJECT_NOT_FOUND', '搜索结果不存在');
  return { type: 'search', data: { query, index, text: items[index] } };
}

async function resolveSingleton(address, ctx) {
  const match = /^([a-z_]+)=([a-z_]+)$/.exec(address);
  if (!match) return null;
  const spec = SINGLETONS[match[1]];
  if (!spec || spec.id !== match[2]) return null;
  const data = await callData(ctx, spec.tool, {});
  return { type: match[1], data };
}

export async function resolve(address, { signal, version }, ctx) {
  if (typeof address !== 'string') throw coded('OBJECT_INVALID_REF', '地址必须是字符串');
  const match = /^search=([A-Za-z0-9_-]+)\.(\d+)$/.exec(address);
  if (match) return resolveSearch(match[1], Number(match[2]), ctx);
  const single = await resolveSingleton(address, ctx);
  if (single) return single;
  throw coded('OBJECT_INVALID_REF', '未知的 Safety 文档地址');
}

export const engine = {
  id: 'gateway.search:safety-65f534ed',
  group: 'gateway.search',
  name: 'safety-65f534ed',
  displayName: 'Safety API 文档',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['Safety API quickstart', 'How does the Safety API handle conversations?'],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      const q = typeof query === 'string' ? query.trim() : '';
      if (!q) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: '查询词不能为空' },
        };
      }
      try {
        const token = encodeQuery(q);
        const items = await searchItems(q, ctx, options?.recallLimit ?? 10);
        return {
          ok: true,
          latencyMs: Date.now() - started,
          results: items.map((text, index) => ({
            ref: `${ADAPTER}@search=${token}.${index}`,
            text,
          })),
        };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: error?.message || 'Safety 文档搜索失败' },
        };
      }
    },
  },
};
