const ADAPTER = 'besidka-405483e5';

function err(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function asObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
}

function firstString(...values) {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  }
  return null;
}

function classify(error) {
  const message = String(error && error.message ? error.message : error || '上游读取失败');
  if (/401|403|unauthor|forbidden|login|oauth|credential|token/i.test(message)) {
    return err('OBJECT_AUTH_REQUIRED', message);
  }
  if (/404|not[ _-]?found|no such/i.test(message)) {
    return err('OBJECT_NOT_FOUND', message);
  }
  return err('OBJECT_UNAVAILABLE', message);
}

function parsePayload(response) {
  if (response && response.structuredContent !== undefined) return response.structuredContent;
  const content = Array.isArray(response && response.content) ? response.content : [];
  const textItem = content.find((item) => item && item.type === 'text' && typeof item.text === 'string');
  if (!textItem) throw err('OBJECT_UNAVAILABLE', '上游未返回结构化内容');
  try {
    return JSON.parse(textItem.text);
  } catch {
    return { text: textItem.text };
  }
}

async function call(ctx, tool, args) {
  let response;
  try {
    response = await ctx.mcp.call(tool, args);
  } catch (error) {
    throw classify(error);
  }
  if (response && response.isError) throw classify(response);
  return parsePayload(response);
}

function unwrap(raw, key) {
  const root = asObject(raw);
  if (!root) return null;
  if (asObject(root[key])) return root[key];
  const inner = asObject(root.data);
  if (!inner) return root;
  if (asObject(inner[key])) return inner[key];
  return inner;
}

function readAddress(address, prefix) {
  const match = new RegExp(`^${prefix}=(.+)$`).exec(address);
  if (!match) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return match[1];
  }
}

function projectLink(data) {
  const project = data && data.project;
  const id = firstString(
    data && data.projectId,
    data && data.project_id,
    project && project.id,
    typeof project === 'string' ? project : null
  );
  if (!id) return null;
  return { ref: `${ADAPTER}@project=${encodeURIComponent(id)}`, text: '所属项目' };
}

function attachProject(result) {
  const link = projectLink(result.data);
  if (link) result.links = { ...(result.links || {}), project: link };
  return result;
}

function extractList(raw, keys) {
  if (Array.isArray(raw)) return raw;
  const root = asObject(raw);
  if (!root) return [];
  for (const key of keys) {
    if (Array.isArray(root[key])) return root[key];
    const nested = asObject(root[key]);
    if (nested && Array.isArray(nested.items)) return nested.items;
  }
  return [];
}

async function resolveChat(slug, ctx) {
  const raw = await call(ctx, 'get_chat', { slug });
  const data = unwrap(raw, 'chat');
  if (!asObject(data)) throw err('OBJECT_NOT_FOUND', '未找到会话');
  return attachProject({ type: 'chat', data });
}

async function resolveProject(id, ctx) {
  const raw = await call(ctx, 'get_project', { id });
  const data = unwrap(raw, 'project');
  if (!asObject(data)) throw err('OBJECT_NOT_FOUND', '未找到项目');
  return { type: 'project', data };
}

async function resolveFile(id, ctx) {
  const raw = await call(ctx, 'get_file', { id });
  const data = unwrap(raw, 'file');
  if (!asObject(data)) throw err('OBJECT_NOT_FOUND', '未找到文件');
  return attachProject({ type: 'file', data });
}

async function resolveModel(id, ctx) {
  const raw = await call(ctx, 'list_models', {});
  const models = extractList(raw, ['models', 'items', 'data']);
  const found = models.find((item) => asObject(item) && String(item.id) === id);
  if (!found) throw err('OBJECT_NOT_FOUND', '未找到模型');
  return { type: 'model', data: found };
}

export async function resolve(address, { signal, version }, ctx) {
  const chat = readAddress(address, 'chat');
  if (chat !== null) return resolveChat(chat, ctx);
  const project = readAddress(address, 'project');
  if (project !== null) return resolveProject(project, ctx);
  const file = readAddress(address, 'file');
  if (file !== null) return resolveFile(file, ctx);
  const model = readAddress(address, 'model');
  if (model !== null) return resolveModel(model, ctx);
  throw err('OBJECT_INVALID_REF', '未知地址');
}

function clampLimit(value) {
  const number = Math.floor(Number(value));
  if (!Number.isFinite(number) || number <= 0) return 20;
  return Math.min(number, 50);
}

function toSearchResult(item) {
  const outer = asObject(item);
  if (!outer) return null;
  const chat = asObject(outer.chat) || outer;
  const slug = firstString(chat.slug, chat.id, outer.slug, outer.id);
  if (!slug) return null;
  const title = firstString(chat.title, chat.name, outer.title, outer.name, slug);
  const snippet = firstString(chat.snippet, chat.summary, chat.lastMessage, outer.snippet, outer.summary);
  const text = (snippet ? `${title} — ${snippet}` : title).replace(/\s+/g, ' ').trim();
  return { ref: `${ADAPTER}@chat=${encodeURIComponent(slug)}`, text };
}

export const engine = {
  id: 'gateway.search:besidka-405483e5',
  group: 'gateway.search',
  name: 'besidka-405483e5',
  displayName: 'Besidka 会话搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['项目计划', '部署记录']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const startedAt = Date.now();
      const text = String(query || '').trim();
      if (!text) {
        return { ok: false, latencyMs: 0, error: { kind: 'api', message: '查询不能为空' } };
      }
      try {
        const limit = clampLimit(options && options.recallLimit);
        const raw = await call(ctx, 'search_chats', { query: text, limit });
        const items = extractList(raw, ['results', 'chats', 'items', 'data']);
        const results = items.slice(0, limit).map(toSearchResult).filter(Boolean);
        return { ok: true, latencyMs: Date.now() - startedAt, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - startedAt,
          error: { kind: 'api', message: String(error && error.message ? error.message : error) }
        };
      }
    }
  }
};
