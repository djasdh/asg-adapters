const ADAPTER_ID = 'shj1995-creatorflow-194a7347';
const LIST_KEYS = ['items', 'works', 'accounts', 'templates', 'data'];
const AUTH_ERROR = /unauthor|forbidden|401|403|api[ _-]?key|鉴权|未授权/i;
const NOT_FOUND_ERROR = /not[ _-]?found|no such|404|不存在|未找到/i;

function adapterError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function invalidRef() {
  return adapterError('OBJECT_INVALID_REF', '地址格式无效');
}

function notFound(kind, id) {
  return adapterError('OBJECT_NOT_FOUND', `未找到${kind}: ${id}`);
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isTextPart(item) {
  return Boolean(item) && item.type === 'text' && typeof item.text === 'string';
}

function getTextPart(item) {
  return item.text;
}

function extractText(result) {
  if (!result || !Array.isArray(result.content)) return '';
  return result.content.filter(isTextPart).map(getTextPart).join('\n');
}

function classifyUpstreamError(message) {
  if (AUTH_ERROR.test(message)) return 'OBJECT_AUTH_REQUIRED';
  if (NOT_FOUND_ERROR.test(message)) return 'OBJECT_NOT_FOUND';
  return 'UPSTREAM_ERROR';
}

function decodeResult(result) {
  if (!isObject(result)) throw adapterError('UPSTREAM_ERROR', '上游返回结构无效');
  if (result.structuredContent != null) return result.structuredContent;
  const text = extractText(result);
  if (!text) throw adapterError('UPSTREAM_ERROR', '上游未返回数据');
  try {
    return JSON.parse(text);
  } catch {
    throw adapterError('UPSTREAM_ERROR', '上游返回的不是有效 JSON');
  }
}

async function callTool(ctx, source, args) {
  let result;
  try {
    result = await ctx.mcp.call(source, args);
  } catch (error) {
    const message = error?.message || String(error);
    throw adapterError(classifyUpstreamError(message), message);
  }
  if (result?.isError) {
    const message = extractText(result) || '上游工具返回错误';
    throw adapterError(classifyUpstreamError(message), message);
  }
  return decodeResult(result);
}

function unwrapItem(data, key) {
  if (!isObject(data)) return data;
  const candidate = data[key] ?? data.item ?? data.data;
  return isObject(candidate) ? candidate : data;
}

function listFrom(data) {
  if (Array.isArray(data)) return data;
  if (!isObject(data)) return [];
  for (const key of LIST_KEYS) {
    if (Array.isArray(data[key])) return data[key];
  }
  return [];
}

function findById(items, id) {
  for (const item of items) {
    if (isObject(item) && String(item.id ?? '') === String(id)) return item;
  }
  return null;
}

function decodeId(raw) {
  let id;
  try {
    id = decodeURIComponent(raw);
  } catch {
    throw invalidRef();
  }
  if (!id) throw invalidRef();
  return id;
}

function refFor(type, id) {
  return `${ADAPTER_ID}@${type}=${encodeURIComponent(String(id))}`;
}

function oneLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function compact(parts) {
  const out = [];
  for (const part of parts) {
    const text = oneLine(part);
    if (text) out.push(text);
  }
  return out.join('｜');
}

function joinValues(value, prefix) {
  if (!Array.isArray(value)) return '';
  return value.map((entry) => `${prefix}${oneLine(entry)}`).join(' ');
}

function contains(value, needle) {
  if (typeof value === 'string') return value.toLowerCase().includes(needle);
  if (Array.isArray(value)) return value.some((entry) => contains(entry, needle));
  return false;
}

function textMatches(fields, needle) {
  for (const field of fields) {
    if (contains(field, needle)) return true;
  }
  return false;
}

function normalizeLimit(options) {
  const raw = Number(options?.recallLimit);
  if (!Number.isFinite(raw) || raw <= 0) return 10;
  return Math.min(50, Math.floor(raw));
}

function videoText(work) {
  return compact(['视频', work.title, work.status]);
}

function channelText(account) {
  return compact([
    '发布渠道',
    account.name,
    account.isDefault ? '默认账号' : '',
    joinValues(account.enabledPlatforms, '')
  ]);
}

function workflowText(template) {
  return compact([
    '发布工作流模板',
    template.name,
    template.description,
    joinValues(template.tags, '#')
  ]);
}

function accountFields(account) {
  return [account.name, account.notes, account.id];
}

function workflowFields(template) {
  return [template.name, template.description, template.tags, template.defaultPlatforms, template.id];
}

function collectVideos(data, limit) {
  const out = [];
  for (const item of listFrom(data)) {
    if (!isObject(item) || item.id == null) continue;
    out.push({ ref: refFor('video', item.id), text: videoText(item) });
    if (out.length >= limit) break;
  }
  return out;
}

function collectMatches(data, query, limit, toFields, toText, type) {
  const needle = query.trim().toLowerCase();
  const out = [];
  for (const item of listFrom(data)) {
    if (!isObject(item) || item.id == null) continue;
    if (!textMatches(toFields(item), needle)) continue;
    out.push({ ref: refFor(type, item.id), text: toText(item) });
    if (out.length >= limit) break;
  }
  return out;
}

function mergeLimited(groups, limit) {
  const out = [];
  let index = 0;
  while (out.length < limit) {
    let progressed = false;
    for (const group of groups) {
      if (index < group.length) {
        out.push(group[index]);
        progressed = true;
        if (out.length >= limit) break;
      }
    }
    if (!progressed) break;
    index++;
  }
  return out;
}

function channelLinks(item) {
  const accountId = item.accountId ?? item.account_id;
  if (typeof accountId !== 'string' || !accountId.trim()) return {};
  return {
    channel: {
      ref: refFor('channel', accountId.trim()),
      text: '发布渠道账号'
    }
  };
}

function withLinks(result, links) {
  return Object.keys(links).length ? { ...result, links } : result;
}

async function resolveVideo(id, ctx) {
  const data = await callTool(ctx, 'cf_get_work', { id });
  const work = unwrapItem(data, 'work');
  if (!isObject(work)) throw adapterError('UPSTREAM_ERROR', '作品数据结构无效');
  return withLinks({ type: 'video', data: work }, channelLinks(work));
}

async function resolveChannel(id, ctx) {
  const data = await callTool(ctx, 'cf_list_accounts', {});
  const account = findById(listFrom(data), id);
  if (!account) throw notFound('发布渠道账号', id);
  return { type: 'channel', data: account };
}

async function resolveWorkflow(id, ctx) {
  const data = await callTool(ctx, 'cf_list_templates', {});
  const template = findById(listFrom(data), id);
  if (!template) throw notFound('发布工作流模板', id);
  return withLinks({ type: 'workflow', data: template }, channelLinks(template));
}

async function resolveUser(id, ctx) {
  if (id !== 'local') throw notFound('本地用户', id);
  const data = await callTool(ctx, 'cf_get_settings', {});
  const settings = unwrapItem(data, 'settings');
  if (!isObject(settings)) throw adapterError('UPSTREAM_ERROR', '设置数据结构无效');
  return { type: 'user', data: { ...settings, id: 'local' } };
}

async function runSearch(query, options, ctx) {
  const limit = normalizeLimit(options);
  const [worksData, accountsData, templatesData] = await Promise.all([
    callTool(ctx, 'cf_list_works', { q: query, limit }),
    callTool(ctx, 'cf_list_accounts', {}),
    callTool(ctx, 'cf_list_templates', {})
  ]);
  const groups = [
    collectVideos(worksData, limit),
    collectMatches(accountsData, query, limit, accountFields, channelText, 'channel'),
    collectMatches(templatesData, query, limit, workflowFields, workflowText, 'workflow')
  ];
  return mergeLimited(groups, limit);
}

async function search(query, options, ctx) {
  const started = Date.now();
  const q = typeof query === 'string' ? query.trim() : '';
  if (!q) {
    return { ok: false, latencyMs: 0, error: { kind: 'api', message: '查询词不能为空' } };
  }
  try {
    const results = await runSearch(q, options, ctx);
    return { ok: true, latencyMs: Date.now() - started, results };
  } catch (error) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      error: { kind: 'api', message: error?.message || String(error) }
    };
  }
}

export async function resolve(address, _options, ctx) {
  const eq = typeof address === 'string' ? address.indexOf('=') : -1;
  if (eq <= 0) throw invalidRef();
  const type = address.slice(0, eq);
  const id = decodeId(address.slice(eq + 1));
  switch (type) {
    case 'video':
      return resolveVideo(id, ctx);
    case 'channel':
      return resolveChannel(id, ctx);
    case 'workflow':
      return resolveWorkflow(id, ctx);
    case 'user':
      return resolveUser(id, ctx);
    default:
      throw invalidRef();
  }
}

export const engine = {
  id: 'gateway.search:shj1995-creatorflow-194a7347',
  group: 'gateway.search',
  name: 'shj1995-creatorflow-194a7347',
  displayName: 'CreatorFlow 创流',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['科普', '默认账号']
    }
  ],
  runtime: {
    kind: 'search',
    search
  }
};
