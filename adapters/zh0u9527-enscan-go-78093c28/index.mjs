const ADAPTER_ID = 'zh0u9527-enscan-go-78093c28';
const TOOL_SEARCH = '根据关键词详细信息';
const TOOL_BASE = '根据PID获取企业基本信息';
const TOOL_PAGE = '根据pid分页获取信息';

const CATEGORY_LABELS = {
  icp: 'ICP备案',
  weibo: '微博',
  wechat: '微信公众号',
  app: 'APP',
  job: '招聘信息',
  wx_app: '微信小程序',
  copyright: '软件著作权'
};

const PAGE_CATEGORIES = {
  aqc: ['icp', 'weibo', 'wechat', 'app', 'job', 'copyright'],
  rb: ['icp', 'app', 'wx_app', 'job', 'copyright']
};

function objectError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function isNoResult(text) {
  return /没有查询到|未查询到|无结果|no result/i.test(text);
}

function upstreamError(message) {
  const text = String(message || '上游工具调用失败');
  if (isNoResult(text)) return objectError('OBJECT_NOT_FOUND', text);
  if (/(cookie|登录|登陆|安全验证|账号|401|unauthorized)/i.test(text)) {
    return objectError('OBJECT_AUTH_REQUIRED', text);
  }
  return objectError('OBJECT_API_ERROR', text);
}

function resultText(result) {
  const content = result && Array.isArray(result.content) ? result.content : [];
  const textItem = content.find((item) => item && item.type === 'text' && typeof item.text === 'string') || content[0];
  return textItem && typeof textItem.text === 'string' ? textItem.text : '';
}

function parseResult(result) {
  if (result && result.isError) {
    throw upstreamError(resultText(result).trim() || '上游工具返回错误');
  }
  if (result && result.structuredContent != null) return result.structuredContent;
  const text = resultText(result).trim();
  if (!text) throw objectError('OBJECT_NOT_FOUND', '上游未返回数据');
  try {
    return JSON.parse(text);
  } catch {
    throw objectError('OBJECT_API_ERROR', '上游返回内容不是 JSON');
  }
}

async function callTool(ctx, tool, args) {
  let result;
  try {
    result = await ctx.mcp.call(tool, args);
  } catch (error) {
    throw upstreamError(error && error.message ? error.message : '上游工具调用失败');
  }
  return parseResult(result);
}

function companyRef(source, pid) {
  return `${ADAPTER_ID}@company=${source}:${pid}`;
}

function pageRef(source, pid, category, page) {
  return `${ADAPTER_ID}@company_page=${source}:${pid}:${category}:${page}`;
}

function parseCompanyAddress(address) {
  const match = /^company=(aqc|tyc|rb):([^\s:@]+)$/.exec(address);
  if (!match) {
    throw objectError('OBJECT_INVALID_REF', '公司地址无效，应为 company=<aqc|tyc|rb>:<pid>');
  }
  return { source: match[1], pid: match[2] };
}

function parsePageAddress(address) {
  const match = /^company_page=(aqc|rb):([^\s:@]+):(icp|weibo|wechat|app|job|wx_app|copyright):([1-9]\d*)$/.exec(address);
  if (!match) {
    throw objectError('OBJECT_INVALID_REF', '分页地址无效，应为 company_page=<aqc|rb>:<pid>:<category>:<page>');
  }
  const source = match[1];
  const category = match[3];
  if (!PAGE_CATEGORIES[source].includes(category)) {
    throw objectError('OBJECT_INVALID_REF', `数据源 ${source} 不支持分类 ${category}`);
  }
  return { source, pid: match[2], category, page: Number(match[4]) };
}

function companyLinks(source, pid) {
  const links = {};
  for (const category of PAGE_CATEGORIES[source] || []) {
    links[category] = {
      ref: pageRef(source, pid, category, 1),
      text: `${CATEGORY_LABELS[category] || category}（第 1 页）`
    };
  }
  return links;
}

function toCompanyData(raw, source, pid) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw objectError('OBJECT_NOT_FOUND', '未找到该公司');
  }
  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  if (!name) throw objectError('OBJECT_NOT_FOUND', '未找到该公司');
  const rawPid = typeof raw.pid === 'string' && raw.pid.trim() ? raw.pid.trim() : pid;
  return { ...raw, source, pid: rawPid, name };
}

async function resolveCompany(ctx, source, pid) {
  const raw = await callTool(ctx, TOOL_BASE, { type: source, name: pid });
  const data = toCompanyData(raw, source, pid);
  const links = companyLinks(source, pid);
  return Object.keys(links).length ? { type: 'company', data, links } : { type: 'company', data };
}

async function resolvePage(ctx, target) {
  const raw = await callTool(ctx, TOOL_PAGE, {
    type: target.source,
    name: target.pid,
    filed: target.category,
    page: String(target.page)
  });
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw objectError('OBJECT_API_ERROR', '上游分页工具未返回对象');
  }
  const list = raw.list == null ? [] : raw.list;
  if (!Array.isArray(list)) {
    throw objectError('OBJECT_API_ERROR', '上游分页结果缺少 list 数组');
  }
  const total = Number(raw.total) || 0;
  const size = Number(raw.size) || 0;
  const hasNext = Boolean(raw.has_next) || (size > 0 && target.page * size < total);
  const data = {
    source: target.source,
    pid: target.pid,
    category: target.category,
    page: target.page,
    size,
    total,
    has_next: hasNext,
    items: list
  };
  const links = {};
  if (target.page > 1) {
    links.prev = {
      ref: pageRef(target.source, target.pid, target.category, target.page - 1),
      text: `上一页（第 ${target.page - 1} 页）`
    };
  }
  if (hasNext) {
    links.next = {
      ref: pageRef(target.source, target.pid, target.category, target.page + 1),
      text: `下一页（第 ${target.page + 1} 页）`
    };
  }
  return Object.keys(links).length ? { type: 'company_page', data, links } : { type: 'company_page', data };
}

export async function resolve(address, options, ctx) {
  if (typeof address !== 'string') {
    throw objectError('OBJECT_INVALID_REF', '地址必须是字符串');
  }
  if (address.startsWith('company=')) {
    const target = parseCompanyAddress(address);
    return resolveCompany(ctx, target.source, target.pid);
  }
  if (address.startsWith('company_page=')) {
    return resolvePage(ctx, parsePageAddress(address));
  }
  throw objectError('OBJECT_INVALID_REF', '未知地址');
}

async function searchRows(ctx, query) {
  let raw;
  try {
    raw = await callTool(ctx, TOOL_SEARCH, { type: 'aqc', name: query });
  } catch (error) {
    if (error && error.code === 'OBJECT_NOT_FOUND') return [];
    throw error;
  }
  if (!Array.isArray(raw)) {
    throw objectError('OBJECT_API_ERROR', '上游搜索工具未返回候选数组（请检查同名工具冲突）');
  }
  return raw;
}

function toSearchResult(row) {
  if (!row || typeof row !== 'object' || Array.isArray(row)) return null;
  const pid = typeof row.pid === 'string' ? row.pid.trim() : '';
  const name = typeof row.name === 'string' ? row.name.trim() : '';
  if (!pid || !name) return null;
  const parts = [name];
  if (row.legal_person) parts.push(`法人:${row.legal_person}`);
  if (row.status) parts.push(`状态:${row.status}`);
  if (row.registered_capital) parts.push(`注册资本:${row.registered_capital}`);
  parts.push(`PID:${pid}`);
  return {
    ref: companyRef('aqc', pid),
    text: parts.join(' | ').replace(/\s+/g, ' ').trim()
  };
}

async function search(query, options, ctx) {
  const started = Date.now();
  try {
    const text = typeof query === 'string' ? query.trim() : '';
    if (!text) throw objectError('OBJECT_INVALID_REF', '查询词不能为空');
    if (options && options.signal && options.signal.aborted) throw new Error('搜索已取消');
    const rows = await searchRows(ctx, text);
    const requested = Number(options && options.recallLimit);
    const limit = Math.max(1, Math.min(requested > 0 ? Math.floor(requested) : 10, 10));
    const results = rows.map(toSearchResult).filter(Boolean).slice(0, limit);
    return { ok: true, latencyMs: Date.now() - started, results };
  } catch (error) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      error: { kind: 'api', message: error && error.message ? error.message : '搜索失败' }
    };
  }
}

export const engine = {
  id: 'gateway.search:zh0u9527-enscan-go-78093c28',
  group: 'gateway.search',
  name: 'zh0u9527-enscan-go-78093c28',
  displayName: 'ENScan_GO 企业搜索',
  capabilities: () => [
    { category: 'general', requiresQuery: true, examples: ['小米'] }
  ],
  runtime: { kind: 'search', search }
};
