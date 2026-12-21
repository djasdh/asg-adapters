const ADAPTER = 'levea-autonomous-ai-video-editor-37-df527091';

function codedError(code, message) {
  return Object.assign(new Error(message), { code });
}

function invalidRef() {
  return codedError('OBJECT_INVALID_REF', '未知地址');
}

function notFound(message) {
  return codedError('OBJECT_NOT_FOUND', message);
}

function ambiguous(message) {
  return codedError('OBJECT_AMBIGUOUS', message);
}

function formatError(message) {
  return codedError('OBJECT_UPSTREAM_FORMAT', message);
}

function upstreamError(message) {
  const auth = /401|authentication|api[\s_-]?key|credential|unauthor/i.test(message);
  return Object.assign(new Error(message), auth ? { code: 'OBJECT_AUTH_REQUIRED' } : {});
}

function str(value) {
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return '';
}

function textOf(result) {
  const blocks = Array.isArray(result?.content) ? result.content : [];
  return blocks
    .filter((block) => block && block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('\n');
}

function errorText(result) {
  const text = textOf(result).trim();
  return text ? text.slice(0, 1000) : '';
}

function structured(result) {
  const data = result.structuredContent;
  if (data !== undefined && data !== null) return data;
  const text = textOf(result).trim();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    throw upstreamError('上游返回非 JSON 文本');
  }
}

function errorMessage(data) {
  const error = data.error;
  if (typeof error === 'string' && error) return error;
  if (error && typeof error === 'object' && typeof error.message === 'string' && error.message) return error.message;
  return str(data.message) || '上游操作失败';
}

function payload(result) {
  if (!result) throw upstreamError('上游未返回结果');
  if (result.isError) throw upstreamError(errorText(result) || '上游工具返回错误');
  const data = structured(result);
  if (data === null || typeof data !== 'object') throw upstreamError('上游返回格式异常');
  if (data.success === false) throw upstreamError(errorMessage(data));
  return data;
}

function findList(data, keys) {
  const roots = [data, data?.data, data?.result];
  for (const root of roots) {
    if (Array.isArray(root)) return root;
    if (!root || typeof root !== 'object') continue;
    for (const key of keys) {
      if (Array.isArray(root[key])) return root[key];
    }
  }
  return null;
}

function projectIdOf(project) {
  return str(project?.id) || str(project?.projectId) || str(project?.project_id) || str(project?.project?.id);
}

function projectNameOf(project) {
  return str(project?.name) || str(project?.title) || str(project?.project?.name) || str(project?.project?.title);
}

function templateKeys(template) {
  return [template?.id, template?.template_id, template?.templateId, template?.slug]
    .map(str)
    .filter(Boolean);
}

function templateIdOf(template) {
  return templateKeys(template)[0] || '';
}

async function listProjects(ctx) {
  const data = payload(await ctx.mcp.call('list_projects', {}));
  const list = findList(data, ['projects', 'items', 'results']);
  if (!list) throw formatError('list_projects 未返回项目数组');
  return list.filter((item) => item && typeof item === 'object' && !Array.isArray(item));
}

async function listTemplates(ctx) {
  const data = payload(await ctx.mcp.call('list_caption_templates', {}));
  const list = findList(data, ['templates', 'caption_templates', 'captionTemplates', 'items', 'results']);
  if (!list) throw formatError('list_caption_templates 未返回模板数组');
  return list.filter((item) => item && typeof item === 'object' && !Array.isArray(item));
}

async function getProject(ctx, id) {
  return payload(await ctx.mcp.call('get_project', { project_id: id }));
}

function decodeKey(address, type) {
  const prefix = `${type}=`;
  if (!address.startsWith(prefix)) throw invalidRef();
  const raw = address.slice(prefix.length);
  if (!raw) throw invalidRef();
  try {
    const key = decodeURIComponent(raw);
    if (!key.trim()) throw invalidRef();
    return key;
  } catch (error) {
    if (error && error.code === 'OBJECT_INVALID_REF') throw error;
    throw invalidRef();
  }
}

function projectMatches(project, key) {
  return projectIdOf(project) === key || projectNameOf(project) === key;
}

async function resolveVideo(key, ctx) {
  const projects = await listProjects(ctx);
  const hits = projects.filter((project) => projectMatches(project, key));
  if (hits.length === 0) throw notFound('未找到匹配的视频项目');
  let chosen = hits[0];
  if (hits.length > 1) {
    const byId = hits.filter((project) => projectIdOf(project) === key);
    if (byId.length !== 1) throw ambiguous('项目名匹配到多个项目，请改用项目 ID');
    chosen = byId[0];
  }
  const id = projectIdOf(chosen);
  if (!id) throw notFound('项目记录缺少可用的 project_id');
  const data = await getProject(ctx, id);
  return { type: 'video', data };
}

async function resolveSubtitle(key, ctx) {
  const templates = await listTemplates(ctx);
  const hits = templates.filter((template) => templateKeys(template).includes(key));
  if (hits.length === 0) throw notFound('未找到匹配的字幕模板');
  if (hits.length > 1) throw ambiguous('字幕模板标识匹配到多个模板');
  return { type: 'subtitle', data: hits[0] };
}

export async function resolve(address, _options, ctx) {
  if (address.startsWith('video=')) return resolveVideo(decodeKey(address, 'video'), ctx);
  if (address.startsWith('subtitle=')) return resolveSubtitle(decodeKey(address, 'subtitle'), ctx);
  throw invalidRef();
}

function fieldText(value) {
  if (typeof value === 'string' || typeof value === 'number') return String(value);
  if (Array.isArray(value)) {
    return value
      .filter((item) => typeof item === 'string' || typeof item === 'number')
      .map(String)
      .join(' ');
  }
  return '';
}

function includesQuery(item, query, fields) {
  const haystack = fields
    .map((field) => fieldText(item?.[field]))
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  return query
    .split(/\s+/)
    .filter(Boolean)
    .every((term) => haystack.includes(term));
}

function oneLine(text) {
  return text.replace(/\s+/g, ' ').trim();
}

function makeRef(type, value) {
  return `${ADAPTER}@${type}=${encodeURIComponent(value)}`;
}

function projectCandidate(project, query) {
  const id = projectIdOf(project);
  if (!id) return null;
  if (!includesQuery(project, query, ['name', 'title', 'description', 'summary'])) return null;
  const name = projectNameOf(project) || id;
  return {
    ref: makeRef('video', id),
    text: oneLine(`视频项目 ${name} (${id})`)
  };
}

function templateCandidate(template, query) {
  const id = templateIdOf(template);
  if (!id) return null;
  const fields = ['id', 'slug', 'template_id', 'name', 'description', 'summary', 'category', 'tags'];
  if (!includesQuery(template, query, fields)) return null;
  const name = str(template?.name) || id;
  const description = str(template?.description) || str(template?.summary);
  let text = `字幕模板 ${name} (${id})`;
  if (description) text += `：${description}`;
  return {
    ref: makeRef('subtitle', id),
    text: oneLine(text)
  };
}

function recallLimit(options) {
  const limit = Number(options?.recallLimit);
  return Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : 20;
}

function messageOf(error) {
  return error instanceof Error ? error.message : String(error);
}

export const engine = {
  id: 'gateway.search:levea-video',
  group: 'gateway.search',
  name: 'levea-video',
  displayName: 'Levea 项目与字幕模板',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['hormozi caption', 'podcast project', '字幕模板']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const normalized = String(query ?? '').trim().toLowerCase();
        if (!normalized) {
          return { ok: true, latencyMs: Date.now() - started, results: [] };
        }
        const [projects, templates] = await Promise.all([listProjects(ctx), listTemplates(ctx)]);
        const results = [];
        for (const project of projects) {
          const candidate = projectCandidate(project, normalized);
          if (candidate) results.push(candidate);
        }
        for (const template of templates) {
          const candidate = templateCandidate(template, normalized);
          if (candidate) results.push(candidate);
        }
        return {
          ok: true,
          latencyMs: Date.now() - started,
          results: results.slice(0, recallLimit(options))
        };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: messageOf(error) }
        };
      }
    }
  }
};
