const STUDIOS = new Set(['ad', 'director', 'shorts']);
const PREFIX = 'sunra@';

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function normalizeText(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function upstreamError(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function invalidRef(message) {
  return upstreamError(message, 'OBJECT_INVALID_REF');
}

function mapErrorCode(payload) {
  if (!isObject(payload)) return undefined;
  const code = String(payload.code ?? payload.error?.code ?? '');
  if (!code) return undefined;
  if (code.endsWith('_not_found')) return 'OBJECT_NOT_FOUND';
  if (code === 'guest_read_only' || code.includes('auth') || code.includes('unauthorized')) {
    return 'OBJECT_AUTH_REQUIRED';
  }
  return undefined;
}

function contentText(content) {
  if (!Array.isArray(content)) return '';
  return content
    .filter(item => item && typeof item.text === 'string')
    .map(item => item.text)
    .join('\n')
    .trim();
}

function extractPayload(response) {
  if (!response) throw upstreamError('上游未返回结果');
  if (response.structuredContent !== undefined && response.structuredContent !== null) {
    return response.structuredContent;
  }
  const text = contentText(response.content);
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

function errorMessageOf(payload, fallback) {
  if (isObject(payload)) {
    return normalizeText(payload.message ?? payload.error?.message ?? payload.code ?? fallback) || fallback;
  }
  if (typeof payload === 'string') return normalizeText(payload) || fallback;
  return fallback;
}

function assertPayload(response, payload) {
  if (response.isError) {
    throw upstreamError(errorMessageOf(payload, '上游返回错误'), mapErrorCode(payload));
  }
  if (payload === null || payload === undefined) {
    throw upstreamError('上游未返回可解析内容');
  }
  if (isObject(payload) && payload.ok === false) {
    throw upstreamError(errorMessageOf(payload, '上游拒绝读取'), mapErrorCode(payload));
  }
  return payload;
}

function parseResult(response) {
  const payload = extractPayload(response);
  return assertPayload(response, payload);
}

function unwrap(payload) {
  if (isObject(payload) && payload.result !== undefined) return payload.result;
  return payload;
}

function requireObjectData(data, label) {
  if (!isObject(data)) throw upstreamError(`上游 ${label} 结果不是对象`, 'OBJECT_UNREADABLE');
  return data;
}

async function invoke(tool, args, ctx) {
  const response = await ctx.mcp.call(tool, args);
  return parseResult(response);
}

function decodePart(text) {
  try {
    return decodeURIComponent(text);
  } catch {
    throw invalidRef('地址中的标识编码无效');
  }
}

async function runStudio(studio, action, projectId, ctx) {
  const args = { command: studio, action, args: {} };
  if (projectId !== undefined) args.project_id = projectId;
  return invoke('run_command', args, ctx);
}

function parseStudioValue(value, kind) {
  const match = /^(ad|director|shorts)(?::(.+))?$/.exec(value);
  if (!match) throw invalidRef(`未知的 ${kind} 地址`);
  return { studio: match[1], tail: match[2] };
}

function projectIdOf(project) {
  if (!isObject(project)) return '';
  const id = project.project_id ?? project.id;
  return typeof id === 'string' ? id.trim() : '';
}

function projectText(project, id) {
  return normalizeText(project.name ?? project.title ?? id) || id;
}

function projectsFrom(result) {
  if (Array.isArray(result)) return result;
  if (isObject(result) && Array.isArray(result.projects)) return result.projects;
  throw upstreamError('上游项目列表缺少 projects 数组', 'OBJECT_UNREADABLE');
}

async function projectPage(studio, ctx) {
  const payload = await runStudio(studio, 'list_projects', undefined, ctx);
  const list = projectsFrom(unwrap(payload));
  const items = [];
  for (const project of list) {
    const id = projectIdOf(project);
    if (!id) continue;
    items.push({
      ref: `sunra@project=${studio}:${encodeURIComponent(id)}`,
      text: projectText(project, id)
    });
  }
  return { type: 'project', data: { items } };
}

async function projectItem(studio, id, ctx) {
  const payload = await runStudio(studio, 'get_project', id, ctx);
  const result = unwrap(payload);
  const project = isObject(payload.project) ? payload.project : undefined;
  if (!isObject(result) && !project) {
    throw upstreamError('上游项目读取结果格式异常', 'OBJECT_UNREADABLE');
  }
  const data = isObject(result) ? { ...result } : {};
  if (project && !isObject(data.project)) data.project = project;
  return {
    type: 'project',
    data,
    links: {
      catalogue: {
        ref: `sunra@catalogue=${studio}`,
        text: '该项目所属 Studio 的目录'
      }
    }
  };
}

async function resolveProject(value, ctx) {
  const { studio, tail } = parseStudioValue(value, 'project');
  if (tail === undefined) return projectPage(studio, ctx);
  return projectItem(studio, decodePart(tail), ctx);
}

function requireDirectorCatalogue(result) {
  const data = requireObjectData(result, 'Director 目录');
  if (!Array.isArray(data.video_models) && !Array.isArray(data.image_models)) {
    throw upstreamError('上游 Director 目录缺少 video_models/image_models', 'OBJECT_UNREADABLE');
  }
  return data;
}

async function fetchDirectorCatalogue(ctx) {
  const payload = await runStudio('director', 'read_catalogue', undefined, ctx);
  return requireDirectorCatalogue(unwrap(payload));
}

function modelKey(model) {
  for (const field of ['id', 'model_id', 'slug', 'model', 'name']) {
    const value = model[field];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

function modelDisplayName(model, key) {
  const value = model.name ?? model.label ?? model.title ?? key;
  return normalizeText(value) || key;
}

function collectModels(catalogue) {
  const rows = [];
  const fields = [['video', 'video_models'], ['image', 'image_models']];
  for (const [mode, field] of fields) {
    const list = Array.isArray(catalogue[field]) ? catalogue[field] : [];
    for (const raw of list) {
      if (!isObject(raw)) continue;
      const key = modelKey(raw);
      if (!key) continue;
      rows.push({ mode, key, name: modelDisplayName(raw, key), raw });
    }
  }
  return rows;
}

function modelRef(mode, key) {
  return `sunra@model=director:${mode}:${encodeURIComponent(key)}`;
}

function parseModelValue(value) {
  if (value === 'director') return { collection: true };
  const match = /^director:(video|image):(.+)$/.exec(value);
  if (!match) throw invalidRef('未知的 model 地址');
  return { collection: false, mode: match[1], key: decodePart(match[2]) };
}

function findModel(rows, mode, key) {
  const matches = rows.filter(row => row.mode === mode && row.key === key);
  if (!matches.length) throw upstreamError(`未找到模型：${key}`, 'OBJECT_NOT_FOUND');
  if (matches.length > 1) throw invalidRef(`模型标识不唯一：${key}`);
  return matches[0];
}

function modelCollectionData(rows) {
  return {
    items: rows.map(row => ({
      ref: modelRef(row.mode, row.key),
      text: `${row.name}（${row.mode === 'video' ? '视频' : '图片'}）`
    }))
  };
}

async function resolveModel(value, ctx) {
  const parsed = parseModelValue(value);
  const rows = collectModels(await fetchDirectorCatalogue(ctx));
  if (parsed.collection) {
    if (!rows.length) throw upstreamError('Director 模型目录为空', 'OBJECT_NOT_FOUND');
    return { type: 'model', data: modelCollectionData(rows) };
  }
  return { type: 'model', data: findModel(rows, parsed.mode, parsed.key).raw };
}

async function resolveCatalogue(value, ctx) {
  if (!STUDIOS.has(value)) throw invalidRef('未知的 catalogue 地址');
  const payload = await runStudio(value, 'read_catalogue', undefined, ctx);
  const data = requireObjectData(unwrap(payload), '目录');
  return { type: 'catalogue', data };
}

async function resolveAccount(value, ctx) {
  if (value !== 'self') throw invalidRef('未知的 account 地址');
  const payload = await invoke('get_account', {}, ctx);
  const data = requireObjectData(unwrap(payload), '账户');
  return {
    type: 'account',
    data,
    links: {
      balance: {
        ref: 'sunra@balance=self',
        text: '当前账户的可用积分余额'
      }
    }
  };
}

async function resolveBalance(value, ctx) {
  if (value !== 'self') throw invalidRef('未知的 balance 地址');
  const payload = await invoke('get_balance', {}, ctx);
  const data = requireObjectData(unwrap(payload), '余额');
  return { type: 'balance', data };
}

function splitAddress(address) {
  if (typeof address !== 'string' || !address.startsWith(PREFIX)) {
    throw invalidRef('地址必须以 sunra@ 开头');
  }
  const body = address.slice(PREFIX.length);
  const at = body.indexOf('=');
  if (at <= 0) throw invalidRef('地址缺少对象类型或标识');
  return { kind: body.slice(0, at), value: body.slice(at + 1) };
}

export async function resolve(address, runtime, ctx) {
  const { kind, value } = splitAddress(address);
  if (kind === 'model') return resolveModel(value, ctx);
  if (kind === 'project') return resolveProject(value, ctx);
  if (kind === 'account') return resolveAccount(value, ctx);
  if (kind === 'balance') return resolveBalance(value, ctx);
  if (kind === 'catalogue') return resolveCatalogue(value, ctx);
  throw invalidRef(`未知的对象类型：${kind}`);
}

function recallLimitOf(options) {
  const value = Number(options && options.recallLimit);
  if (!Number.isFinite(value) || value <= 0) return 10;
  return Math.min(Math.floor(value), 50);
}

function tokensOf(query) {
  return String(query).toLowerCase().split(/\s+/).filter(Boolean);
}

function modelHaystack(row) {
  return `${row.mode} ${row.key} ${row.name} ${JSON.stringify(row.raw)}`.toLowerCase();
}

function matchesTokens(row, tokens) {
  const haystack = modelHaystack(row);
  return tokens.every(token => haystack.includes(token));
}

function searchResults(rows, query, limit) {
  const tokens = tokensOf(query);
  return rows
    .filter(row => matchesTokens(row, tokens))
    .slice(0, limit)
    .map(row => ({
      ref: modelRef(row.mode, row.key),
      text: normalizeText(`${row.name}（${row.mode === 'video' ? '视频' : '图片'}模型）`)
    }));
}

export const engine = {
  id: 'gateway.search:sunra',
  group: 'gateway.search',
  name: 'sunra',
  displayName: 'Sunra 模型目录',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['veo 视频模型', '图片模型', 'nano banana']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const text = normalizeText(query);
        if (!text) throw upstreamError('搜索词不能为空');
        const rows = collectModels(await fetchDirectorCatalogue(ctx));
        const results = searchResults(rows, text, recallLimitOf(options));
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: {
            kind: 'api',
            message: normalizeText(error && error.message ? error.message : String(error)) || '搜索失败'
          }
        };
      }
    }
  }
};
