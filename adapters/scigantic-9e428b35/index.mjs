const ADAPTER = 'scigantic-9e428b35';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ENTRY_RE = /^\s*\d+\.\s+(.+?)\s+\[id:\s*([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\]\s*$/i;

const TOOL_SEARCH = 'scigantic_9e428b35_search_archives';
const TOOL_ARCHIVE = 'scigantic_9e428b35_get_archive';
const TOOL_SCHEMA = 'scigantic_9e428b35_get_schema_card';

function invalidRef() {
  return Object.assign(new Error('未知地址，应为 dataset=<UUID> 或 schema=<UUID>'), {
    code: 'OBJECT_INVALID_REF'
  });
}

function parseAddress(address) {
  const match = /^(dataset|schema)=([0-9a-f-]{36})$/.exec(String(address).trim());
  if (!match || !UUID_RE.test(match[2])) throw invalidRef();
  return { type: match[1], id: match[2].toLowerCase() };
}

function textContent(result) {
  const blocks = Array.isArray(result?.content) ? result.content : [];
  return blocks
    .filter((block) => block && block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('\n');
}

function upstreamError(result) {
  const message = textContent(result).trim() || '上游工具返回错误';
  let code = 'OBJECT_UPSTREAM_ERROR';
  if (/not found|no archive|unknown archive|404/i.test(message)) code = 'OBJECT_NOT_FOUND';
  else if (/unauthor|forbidden|authentication|api key|401|403/i.test(message)) code = 'OBJECT_AUTH_REQUIRED';
  return Object.assign(new Error(message.slice(0, 500)), { code });
}

async function invoke(ctx, tool, args) {
  const result = await ctx.mcp.call(tool, args);
  if (result?.isError) throw upstreamError(result);
  return result;
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isComposite(value) {
  return isObject(value) || Array.isArray(value);
}

function payload(result) {
  if (isComposite(result?.structuredContent)) return result.structuredContent;
  const text = textContent(result).trim();
  if (!text) {
    throw Object.assign(new Error('上游未返回可读内容'), { code: 'OBJECT_UPSTREAM_ERROR' });
  }
  try {
    const parsed = JSON.parse(text);
    if (isComposite(parsed)) return parsed;
  } catch {
    // 纯文本响应
  }
  return text;
}

async function resolveDataset(id, ctx) {
  const result = await invoke(ctx, TOOL_ARCHIVE, { id });
  return {
    type: 'dataset',
    data: { id, metadata: payload(result) },
    links: {
      schema: {
        ref: `${ADAPTER}@schema=${id}`,
        text: '该数据集的结构 Schema Card'
      }
    }
  };
}

async function resolveSchema(id, ctx) {
  const result = await invoke(ctx, TOOL_SCHEMA, { id });
  const card = payload(result);
  const format = isComposite(card) ? 'structured' : 'text';
  return {
    type: 'schema',
    data: { id, format, card },
    links: {
      dataset: {
        ref: `${ADAPTER}@dataset=${id}`,
        text: '该 Schema Card 对应的数据集档案'
      }
    }
  };
}

export async function resolve(address, context, ctx) {
  const { type, id } = parseAddress(address);
  if (type === 'dataset') return resolveDataset(id, ctx);
  return resolveSchema(id, ctx);
}

function clean(value) {
  return String(value).replace(/\s+/g, ' ').trim();
}

function parseEntries(text) {
  const entries = [];
  let current = null;
  for (const line of String(text).split(/\r?\n/)) {
    const match = ENTRY_RE.exec(line);
    if (match) {
      current = { id: match[2].toLowerCase(), parts: [clean(match[1])] };
      entries.push(current);
      continue;
    }
    if (!current) continue;
    const part = clean(line);
    if (part && !/^source\s*:/i.test(part)) current.parts.push(part);
  }
  return entries.map((entry) => ({
    id: entry.id,
    text: entry.parts.filter(Boolean).join(' — ')
  }));
}

async function runArchiveSearch(query, limit, ctx) {
  const result = await invoke(ctx, TOOL_SEARCH, { query, limit });
  const text = textContent(result);
  if (!text.trim()) {
    throw Object.assign(new Error('上游搜索未返回文本结果'), { code: 'OBJECT_UPSTREAM_ERROR' });
  }
  return text;
}

function normalizeLimit(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return 10;
  return Math.max(1, Math.min(50, Math.floor(number)));
}

function toSearchResults(text, limit) {
  return parseEntries(text)
    .filter((entry) => entry.text)
    .slice(0, limit)
    .map((entry) => ({
      ref: `${ADAPTER}@dataset=${entry.id}`,
      text: entry.text
    }));
}

function failure(started, error) {
  return {
    ok: false,
    latencyMs: Date.now() - started,
    error: {
      kind: 'api',
      message: error instanceof Error ? error.message : String(error)
    }
  };
}

export const engine = {
  id: 'gateway.search:scigantic-9e428b35',
  group: 'gateway.search',
  name: 'scigantic-9e428b35',
  displayName: 'Scigantic 科学数据搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: [
        'EMPIAR cryo-EM raw micrographs',
        'climate reanalysis air temperature'
      ]
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      if (typeof query !== 'string' || !query.trim()) {
        return failure(started, new Error('查询词不能为空'));
      }
      try {
        const limit = normalizeLimit(options?.recallLimit);
        const text = await runArchiveSearch(query.trim(), limit, ctx);
        return {
          ok: true,
          latencyMs: Date.now() - started,
          results: toSearchResults(text, limit)
        };
      } catch (error) {
        return failure(started, error);
      }
    }
  }
};
