const ADAPTER_ID = 'anythink-all-in-one-backend-data-aut-b339302b';
const AUTH_RE = /(unauth|not logged|login|sign[\s-]?in|401|403|forbidden|credential|token)/i;

function fail(message, code = 'OBJECT_UPSTREAM_ERROR') {
  return Object.assign(new Error(message), { code });
}

function parseRef(address) {
  const match = /^([a-z_]+)=([^?]*)(?:\?(.*))?$/.exec(String(address || ''));
  if (!match) throw fail('未知地址格式', 'OBJECT_INVALID_REF');
  return {
    kind: match[1],
    key: match[2],
    params: new URLSearchParams(match[3] || '')
  };
}

function positiveInt(value, name) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1) throw fail(`${name} 必须是正整数`, 'OBJECT_INVALID_REF');
  return n;
}

function pageParams(params) {
  const rawPage = params.get('page');
  const rawLimit = params.get('limit');
  const page = rawPage === null ? 1 : positiveInt(rawPage, 'page');
  const limit = rawLimit === null ? 20 : positiveInt(rawLimit, 'limit');
  if (limit > 100) throw fail('limit 不能超过 100', 'OBJECT_INVALID_REF');
  return { page, limit };
}

function projectValue(project) {
  return String(project?.name || project?.id || '');
}

function projectQuery(project) {
  return encodeURIComponent(projectValue(project));
}

function makeRef(kind, key, project) {
  return `${ADAPTER_ID}@${kind}=${encodeURIComponent(String(key))}?project=${projectQuery(project)}`;
}

function makePageRef(kind, page, limit, project) {
  return `${ADAPTER_ID}@${kind}=page:${page}?project=${projectQuery(project)}&limit=${limit}`;
}

function projectMatches(project, needle) {
  const wanted = String(needle).trim().toLowerCase();
  return String(project?.id) === String(needle).trim()
    || String(project?.name || '').toLowerCase() === wanted;
}

function soleProject(items) {
  if (items.length === 1) return items[0];
  throw fail('存在多个项目或没有项目，请在地址中用 project=<项目名或项目ID> 明确指定', 'OBJECT_INVALID_REF');
}

async function resolveProject(ctx, wanted) {
  const data = await callJson(ctx, 'anythink_projects_list', {});
  const items = toItems(data);
  if (!wanted || !String(wanted).trim()) return soleProject(items);
  const matches = items.filter((item) => projectMatches(item, wanted));
  if (matches.length === 1) return matches[0];
  if (matches.length > 1) throw fail(`项目 "${wanted}" 匹配到多个结果，请使用更精确的项目名或项目ID`, 'OBJECT_INVALID_REF');
  throw fail(`未找到项目 "${wanted}"`, 'OBJECT_NOT_FOUND');
}

function toItems(data) {
  if (Array.isArray(data)) return data;
  if (data && Array.isArray(data.items)) return data.items;
  if (data && Array.isArray(data.projects)) return data.projects;
  if (data && Array.isArray(data.data)) return data.data;
  throw fail('上游返回不是可识别的集合或分页结构', 'OBJECT_UPSTREAM_ERROR');
}

function numberOrNull(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function totalOf(data, items) {
  if (data && typeof data === 'object' && !Array.isArray(data)) {
    const total = numberOrNull(data.total ?? data.total_count ?? data.totalCount);
    if (total !== null) return total;
  }
  return items.length;
}

function hasNextPage(data, items, page, limit) {
  if (data && typeof data === 'object' && !Array.isArray(data)) {
    if (typeof data.has_next_page === 'boolean') return data.has_next_page;
    if (typeof data.hasNextPage === 'boolean') return data.hasNextPage;
    const total = numberOrNull(data.total ?? data.total_count ?? data.totalCount);
    if (total !== null) return page * limit < total;
  }
  return items.length >= limit;
}

function pageLinks(data, items, page, limit, project) {
  const links = {};
  if (page > 1) links.prev = { ref: makePageRef('files', page - 1, limit, project) };
  if (hasNextPage(data, items, page, limit)) {
    links.next = { ref: makePageRef('files', page + 1, limit, project) };
  }
  return links;
}

function summarize(obj, fallback) {
  if (!obj || typeof obj !== 'object') return fallback;
  const title = obj.name ?? obj.title ?? obj.filename ?? obj.file_name ?? fallback;
  const extra = obj.description ?? obj.mime_type ?? obj.content_type;
  return extra ? `${title} · ${extra}` : String(title);
}

function workflowRow(workflow, project) {
  if (!workflow || workflow.id === undefined || workflow.id === null) {
    throw fail('工作流记录缺少 id', 'OBJECT_UPSTREAM_ERROR');
  }
  return {
    ref: makeRef('workflow', workflow.id, project),
    text: summarize(workflow, `工作流 ${workflow.id}`)
  };
}

function fileRow(file, project) {
  if (!file || file.id === undefined || file.id === null) {
    throw fail('文件记录缺少 id', 'OBJECT_UPSTREAM_ERROR');
  }
  return {
    ref: makeRef('file', file.id, project),
    text: summarize(file, `文件 ${file.id}`)
  };
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

async function readWorkflow(ref, ctx) {
  const id = positiveInt(ref.key, 'workflow');
  const project = await resolveProject(ctx, ref.params.get('project') || undefined);
  const data = await callJson(ctx, 'anythink_workflows_get', { project: project.id, id, json: true });
  if (!isPlainObject(data)) throw fail('上游工作流详情不是对象', 'OBJECT_UPSTREAM_ERROR');
  return { type: 'workflow', data };
}

async function readWorkflows(ref, ctx) {
  const project = await resolveProject(ctx, ref.params.get('project') || undefined);
  const data = await callJson(ctx, 'anythink_workflows_list', { project: project.id, json: true });
  const items = toItems(data).map((item) => workflowRow(item, project));
  return { type: 'workflows', data: { items, total: totalOf(data, items) }, links: {} };
}

async function readFile(ref, ctx) {
  const id = positiveInt(ref.key, 'file');
  const project = await resolveProject(ctx, ref.params.get('project') || undefined);
  const data = await callJson(ctx, 'anythink_files_get', { project: project.id, id, json: true });
  if (!isPlainObject(data)) throw fail('上游文件详情不是对象', 'OBJECT_UPSTREAM_ERROR');
  return { type: 'file', data };
}

async function readFiles(ref, ctx) {
  const { page, limit } = pageParams(ref.params);
  const project = await resolveProject(ctx, ref.params.get('project') || undefined);
  const data = await callJson(ctx, 'anythink_files_list', { project: project.id, page, limit, json: true });
  const rawItems = toItems(data);
  const items = rawItems.map((item) => fileRow(item, project));
  const links = pageLinks(data, rawItems, page, limit, project);
  return {
    type: 'files',
    data: { items, page, limit, total: totalOf(data, rawItems) },
    links
  };
}

function normalizeApi(data) {
  if (Array.isArray(data)) return { routes: data };
  if (isPlainObject(data) && Array.isArray(data.routes)) return data;
  throw fail('上游 API 目录响应缺少 routes 数组', 'OBJECT_UPSTREAM_ERROR');
}

async function readApi(ref, ctx) {
  const project = await resolveProject(ctx, ref.params.get('project') || undefined);
  const data = await callJson(ctx, 'anythink_api', { project: project.id, json: true });
  return { type: 'api', data: normalizeApi(data) };
}

function textOf(result) {
  if (!result || !Array.isArray(result.content)) return '';
  return result.content
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n');
}

function parseJsonText(text) {
  const trimmed = String(text || '').replace(/^\uFEFF/, '').trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    throw fail('上游返回内容不是合法 JSON', 'OBJECT_UPSTREAM_ERROR');
  }
}

function resultData(result) {
  if (result && result.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }
  const text = textOf(result);
  return text ? parseJsonText(text) : null;
}

function errorCode(message) {
  return AUTH_RE.test(String(message || '')) ? 'OBJECT_AUTH_REQUIRED' : 'OBJECT_UPSTREAM_ERROR';
}

function toolError(result) {
  const message = textOf(result) || '上游工具返回错误';
  return fail(message, errorCode(message));
}

async function invoke(ctx, tool, args) {
  try {
    return await ctx.mcp.call(tool, args);
  } catch (error) {
    const message = error?.message || '上游 MCP 调用失败';
    throw fail(message, errorCode(message));
  }
}

async function callJson(ctx, tool, args) {
  const result = await invoke(ctx, tool, args);
  if (result && result.isError) throw toolError(result);
  return resultData(result);
}

const HANDLERS = new Map([
  ['workflow', readWorkflow],
  ['workflows', readWorkflows],
  ['file', readFile],
  ['files', readFiles],
  ['api', readApi]
]);

export async function resolve(address, options, ctx) {
  const ref = parseRef(address);
  const handler = HANDLERS.get(ref.kind);
  if (!handler) throw fail('未知的业务对象类型', 'OBJECT_INVALID_REF');
  return handler(ref, ctx);
}
