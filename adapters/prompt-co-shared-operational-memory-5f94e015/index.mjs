const ADAPTER_ID = 'prompt-co-shared-operational-memory-5f94e015';
const REF_PREFIX = `${ADAPTER_ID}@`;
const ENTITY_TYPES = new Set([
  'BUSINESS',
  'PLACE',
  'PRODUCT',
  'WEBSITE',
  'APP',
  'SERVICE',
  'WORKFLOW'
]);

function objectError(message, code) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function invalidRef(message) {
  return objectError(message, 'OBJECT_INVALID_REF');
}

function upstreamError(message) {
  if (/auth|token|credential|unauthori[sz]ed|\b401\b/i.test(message)) {
    return objectError(message, 'OBJECT_AUTH_REQUIRED');
  }
  if (/not found|unknown|no such|\b404\b/i.test(message)) {
    return objectError(message, 'OBJECT_NOT_FOUND');
  }
  return new Error(message);
}

function resultText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  const part = content.find(
    (item) => item?.type === 'text' && typeof item.text === 'string'
  );
  return part ? part.text.trim() : '';
}

function readPayload(result) {
  if (result?.isError) {
    throw upstreamError(resultText(result) || '上游读取失败');
  }
  if (result?.structuredContent && typeof result.structuredContent === 'object') {
    return result.structuredContent;
  }
  const text = resultText(result);
  if (!text) throw new Error('上游未返回内容');
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('上游返回的不是 JSON');
  }
  if (!data || typeof data !== 'object') {
    throw new Error('上游返回的不是对象');
  }
  return data;
}

function oneLine(value) {
  if (value === null || value === undefined) return '';
  return String(value).replace(/\s+/g, ' ').trim();
}

function decodePart(raw, label) {
  if (!raw) throw invalidRef(`缺少${label}`);
  try {
    return decodeURIComponent(raw);
  } catch {
    throw invalidRef(`${label} 编码无效`);
  }
}

function numericId(id) {
  return /^\d+$/.test(id) ? Number(id) : id;
}

function threadRef(id) {
  return `${REF_PREFIX}thread=${encodeURIComponent(String(id))}`;
}

function entityRef(id) {
  return `${REF_PREFIX}entity=${encodeURIComponent(String(id))}`;
}

function parsePageAddress(address, base) {
  const suffix = address.slice(base.length);
  if (!suffix) return new URLSearchParams();
  if (!suffix.startsWith('?')) throw invalidRef('未知地址');
  return new URLSearchParams(suffix.slice(1));
}

function parseAddress(address) {
  if (typeof address !== 'string') throw invalidRef('地址无效');
  if (address.startsWith('thread=')) {
    return { type: 'thread', id: decodePart(address.slice(7), ' thread id') };
  }
  if (address.startsWith('entity=')) {
    return { type: 'entity', id: decodePart(address.slice(7), ' entity id') };
  }
  if (address === 'collection' || address.startsWith('collection?')) {
    return {
      type: 'collection',
      params: parsePageAddress(address, 'collection')
    };
  }
  throw invalidRef('未知地址');
}

function locateThread(data) {
  if (!data || typeof data !== 'object') return null;
  for (const key of ['thread', 'post', 'experience']) {
    const value = data[key];
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  }
  if (data.id !== undefined && data.id !== null && typeof data.title === 'string') {
    return data;
  }
  return null;
}

async function resolveThread(parsed, ctx) {
  const result = await ctx.mcp.call('read_thread', {
    id: numericId(parsed.id)
  });
  const data = readPayload(result);
  const thread = locateThread(data);
  if (!thread) throw new Error('上游响应缺少经验帖');
  if (!thread.entity_id) return { type: 'thread', data };
  return {
    type: 'thread',
    data,
    links: {
      entity: {
        ref: entityRef(thread.entity_id),
        text: oneLine(thread.entity_id)
      }
    }
  };
}

async function resolveEntity(parsed, ctx) {
  const result = await ctx.mcp.call('get_operational_briefing', {
    entity_id: parsed.id
  });
  const data = readPayload(result);
  if (!data.entity || typeof data.entity !== 'object' || !data.entity.id) {
    throw new Error('上游响应缺少 entity');
  }
  return { type: 'entity', data };
}

function normalizeType(value) {
  if (!value) return undefined;
  const type = value.trim().toUpperCase();
  if (!ENTITY_TYPES.has(type)) throw invalidRef(`未知实体类型: ${value}`);
  return type;
}

function readPageArgs(params) {
  const allowed = new Set(['query', 'type', 'after']);
  for (const key of params.keys()) {
    if (!allowed.has(key)) throw invalidRef(`不支持的参数: ${key}`);
  }
  const query = (params.get('query') || '').trim();
  const type = normalizeType(params.get('type'));
  const after = (params.get('after') || '').trim();
  return { query, type, after };
}

function buildPageArgs(args) {
  const out = {};
  if (args.query) out.query = args.query;
  if (args.type) out.type = args.type;
  if (args.after) out.after = args.after;
  return out;
}

function pageRef(args, after) {
  const params = new URLSearchParams();
  if (args.query) params.set('query', args.query);
  if (args.type) params.set('type', args.type);
  if (after) params.set('after', after);
  const qs = params.toString();
  return `${REF_PREFIX}collection${qs ? `?${qs}` : ''}`;
}

function entityItem(entity) {
  if (!entity || typeof entity !== 'object' || !entity.id) {
    throw new Error('上游实体缺少 id');
  }
  const name = oneLine(entity.name) || String(entity.id);
  const type = oneLine(entity.type);
  const description = oneLine(entity.description);
  const kind = type ? ` (${type})` : '';
  const desc = description ? ` — ${description}` : '';
  return {
    ref: entityRef(entity.id),
    text: oneLine(`${name}${kind}${desc}`)
  };
}

async function resolveCollection(parsed, ctx) {
  const args = readPageArgs(parsed.params);
  const data = readPayload(
    await ctx.mcp.call('list_entities', buildPageArgs(args))
  );
  if (!Array.isArray(data.entities)) {
    throw new Error('上游响应缺少 entities');
  }
  const items = data.entities.map(entityItem);
  const links = {};
  if (typeof data.next === 'string' && data.next) {
    links.next = {
      ref: pageRef(args, data.next),
      text: '下一页'
    };
  }
  return { type: 'collection', data: { items }, links };
}

export async function resolve(address, options, ctx) {
  const parsed = parseAddress(address);
  if (parsed.type === 'thread') return resolveThread(parsed, ctx);
  if (parsed.type === 'entity') return resolveEntity(parsed, ctx);
  if (parsed.type === 'collection') return resolveCollection(parsed, ctx);
  throw invalidRef('未知地址');
}

function recallLimit(options) {
  const n = Number(options?.recallLimit);
  if (!Number.isFinite(n) || n <= 0) return 20;
  return Math.min(Math.floor(n), 50);
}

function searchRows(data) {
  if (Array.isArray(data)) return data;
  for (const key of ['results', 'threads', 'items', 'experiences']) {
    if (Array.isArray(data?.[key])) return data[key];
  }
  throw new Error('上游搜索响应缺少结果数组');
}

function searchItem(row) {
  const id = row?.id ?? row?.thread_id;
  if (id === undefined || id === null || id === '') {
    throw new Error('搜索结果缺少 id');
  }
  const title = oneLine(row.title) || '（无标题）';
  const excerpt = oneLine(row.excerpt ?? row.snippet ?? row.summary);
  const entity = row.entity_id ? ` · 主体 ${row.entity_id}` : '';
  return {
    ref: threadRef(id),
    text: excerpt ? `${title} — ${excerpt}${entity}` : `${title}${entity}`
  };
}

export const engine = {
  id: 'gateway.search:prompt-co-operational-memory',
  group: 'gateway.search',
  name: 'prompt-co-operational-memory',
  displayName: 'Prompt & Co. 运营经验',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: [
        'kiosk wants physical card',
        'hotel deposit card name',
        'JFK terminal 4 transfer'
      ]
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const q = oneLine(query);
        if (!q) {
          return {
            ok: false,
            latencyMs: Date.now() - started,
            error: { kind: 'api', message: '查询不能为空' }
          };
        }
        const data = readPayload(
          await ctx.mcp.call('search_experiences', { query: q })
        );
        const results = searchRows(data)
          .slice(0, recallLimit(options))
          .map(searchItem);
        return {
          ok: true,
          latencyMs: Date.now() - started,
          results
        };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: {
            kind: 'api',
            message: error?.message || '搜索失败'
          }
        };
      }
    }
  }
};
