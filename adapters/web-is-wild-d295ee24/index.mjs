const ADAPTER_ID = 'web-is-wild-d295ee24';
const TOOLS = Object.freeze({
  search: 'web_is_wild_search',
  fetch: 'web_is_wild_fetch',
  buildNotes: 'web_is_wild_build_notes',
});

function adapterError(code, message) {
  return Object.assign(new Error(message), {code});
}

function invalidRef(message = '未知地址') {
  return adapterError('OBJECT_INVALID_REF', message);
}

function gameRef(id) {
  return `${ADAPTER_ID}@game=${encodeURIComponent(id)}`;
}

function projectRef(id) {
  return `${ADAPTER_ID}@project=${encodeURIComponent(id)}`;
}

function parseAddress(address) {
  const match = /^(game|project)=(.+)$/.exec(typeof address === 'string' ? address : '');
  if (!match) throw invalidRef();
  let id;
  try {
    id = decodeURIComponent(match[2]);
  } catch {
    throw invalidRef('地址编码无效');
  }
  if (!id) throw invalidRef();
  return {type: match[1], id};
}

function toolText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  return content
    .map(part => (typeof part?.text === 'string' ? part.text : ''))
    .filter(Boolean)
    .join('\n');
}

function errorMessage(result, fallback) {
  const text = toolText(result).trim();
  return text || fallback;
}

function parsePayload(result, label) {
  if (result?.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }
  const text = toolText(result);
  if (!text) throw new Error(`${label}失败：上游未返回内容`);
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${label}失败：上游返回的内容不是 JSON`);
  }
}

function requireObject(payload, label) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error(`${label}失败：上游返回的不是对象`);
  }
  return payload;
}

function authMessage(text) {
  return /(auth|sign[ -]?in|log[ -]?in|login|unauthor|forbidden|401|403|web is wild\+|membership|subscription|upgrade)/i.test(
    String(text || ''),
  );
}

function notFoundMessage(text) {
  return /not found|unknown|no such|invalid/i.test(String(text || ''));
}

async function resolveGame(id, ctx) {
  let result;
  try {
    result = await ctx.mcp.call(TOOLS.fetch, {id});
  } catch (error) {
    throw new Error(`读取作品失败：${String(error?.message || error)}`);
  }
  if (result?.isError) {
    const message = errorMessage(result, '上游返回错误');
    if (notFoundMessage(message)) {
      throw adapterError('OBJECT_NOT_FOUND', `未找到作品 ${id}：${message}`);
    }
    throw new Error(`读取作品失败：${message}`);
  }
  const data = requireObject(parsePayload(result, '读取作品'), '读取作品');
  return {
    type: 'game',
    data,
    links: {
      project: {
        ref: projectRef(id),
        text: '该作品的构建笔记（需 Web Is Wild+ 登录）',
      },
    },
  };
}

async function resolveProject(id, ctx) {
  let result;
  try {
    result = await ctx.mcp.call(TOOLS.buildNotes, {id});
  } catch (error) {
    const message = String(error?.message || error);
    if (authMessage(message)) {
      throw adapterError('OBJECT_AUTH_REQUIRED', '读取构建笔记需要登录 Web Is Wild+');
    }
    throw new Error(`读取构建笔记失败：${message}`);
  }
  if (result?.isError) {
    const message = errorMessage(result, '上游返回错误');
    if (authMessage(message)) {
      throw adapterError('OBJECT_AUTH_REQUIRED', '读取构建笔记需要登录 Web Is Wild+');
    }
    if (notFoundMessage(message)) {
      throw adapterError('OBJECT_NOT_FOUND', `未找到作品 ${id} 的构建笔记：${message}`);
    }
    throw new Error(`读取构建笔记失败：${message}`);
  }
  const data = requireObject(parsePayload(result, '读取构建笔记'), '读取构建笔记');
  return {
    type: 'project',
    data,
    links: {
      game: {
        ref: gameRef(id),
        text: '该作品的公开预览',
      },
    },
  };
}

export async function resolve(address, {signal, version}, ctx) {
  const {type, id} = parseAddress(address);
  if (type === 'game') return resolveGame(id, ctx);
  return resolveProject(id, ctx);
}

function normalizeQuery(query) {
  const text = typeof query === 'string' ? query.trim() : '';
  if (text.length < 1 || text.length > 300) {
    throw new Error('query 长度必须为 1–300 个字符');
  }
  return text;
}

function recallLimit(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return 10;
  return Math.min(Math.floor(number), 20);
}

function extractItems(payload) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') return [];
  for (const key of ['results', 'matches', 'projects', 'items']) {
    if (Array.isArray(payload[key])) return payload[key];
  }
  return [];
}

function firstString(...values) {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

function idOf(item) {
  const value = item.id ?? item.projectId ?? item.project_id;
  if (typeof value === 'string' && value.trim()) return value.trim();
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return '';
}

function toCandidate(item) {
  if (!item || typeof item !== 'object') return null;
  const id = idOf(item);
  if (!id) return null;
  const title = firstString(item.title, item.name) || id;
  const summary = firstString(item.sentence, item.summary, item.description, item.excerpt, item.tagline);
  const url = firstString(item.url, item.link, item.href);
  const text = [title, summary, url]
    .filter(Boolean)
    .join(' — ')
    .replace(/\s+/g, ' ')
    .trim();
  return {ref: gameRef(id), text};
}

export const engine = {
  id: 'gateway.search:web-is-wild-d295ee24',
  group: 'gateway.search',
  name: 'web-is-wild-d295ee24',
  displayName: 'Web Is Wild 作品搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: [
        'cozy 3D bar with warm wood and a working jukebox',
        'racing game where I can race a ghost of my previous lap',
      ],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const normalized = normalizeQuery(query);
        const result = await ctx.mcp.call(TOOLS.search, {query: normalized});
        if (result?.isError) {
          const message = errorMessage(result, '上游搜索失败');
          return {
            ok: false,
            latencyMs: Date.now() - started,
            error: {kind: 'api', message},
          };
        }
        const payload = parsePayload(result, '搜索');
        const limit = recallLimit(options?.recallLimit);
        const results = extractItems(payload)
          .map(toCandidate)
          .filter(Boolean)
          .slice(0, limit);
        return {ok: true, latencyMs: Date.now() - started, results};
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: {kind: 'api', message: String(error?.message || error)},
        };
      }
    },
  },
};
