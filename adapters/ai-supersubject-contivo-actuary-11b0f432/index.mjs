const ADAPTER_ID = 'ai-supersubject-contivo-actuary-11b0f432';
const SEARCH_TOOL = 'contivo_actuary_search_rules';
const GET_TOOL = 'contivo_actuary_get_rule';
const ENGINE_ID = `gateway.search:${ADAPTER_ID}`;

function coded(message, code) {
  return Object.assign(new Error(message), { code });
}

function flat(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function textOf(result) {
  if (!Array.isArray(result?.content)) return '';
  return result.content
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
}

function payload(result) {
  if (result?.isError) throw new Error(textOf(result) || '上游工具返回错误');
  if (result?.structuredContent != null) return result.structuredContent;
  const text = textOf(result);
  if (!text) throw new Error('上游返回空响应');
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

function idOf(item) {
  if (!item || typeof item !== 'object') return '';
  for (const key of ['id', 'rule_id', 'ruleId', '编号', 'doc_id']) {
    const value = item[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  }
  return '';
}

function refOf(id) {
  return `${ADAPTER_ID}@file=${encodeURIComponent(id)}`;
}

function findItems(root) {
  const queue = [[root, 0]];
  const seen = new Set();
  while (queue.length) {
    const [node, depth] = queue.shift();
    if (!node || typeof node !== 'object' || depth > 3 || seen.has(node)) continue;
    seen.add(node);
    if (Array.isArray(node)) {
      if (node.some((item) => item && typeof item === 'object' && idOf(item))) return node;
      continue;
    }
    for (const value of Object.values(node)) {
      if (value && typeof value === 'object') queue.push([value, depth + 1]);
    }
  }
  return [];
}

function itemText(item, id) {
  if (typeof item === 'string') return flat(item) || id;
  const title = item.title ?? item.标题 ?? item.name ?? item.文件名称 ?? item.doc_title;
  const docNo = item.doc_no ?? item.文号 ?? item.发文字号;
  const status = item.status ?? item.效力状态;
  const summary = item.summary ?? item.要点 ?? item.摘要 ?? item.content ?? item.内容;
  const rawNums = item.key_numbers ?? item.关键数字 ?? item.key_data;
  const nums = rawNums && typeof rawNums === 'object' && !Array.isArray(rawNums)
    ? JSON.stringify(rawNums)
    : rawNums;
  const parts = [title, docNo ? `文号 ${docNo}` : '', status, summary, nums]
    .map(flat)
    .filter(Boolean);
  return parts.join('｜') || flat(JSON.stringify(item)) || id;
}

function recallLimit(options) {
  const value = Number(options?.recallLimit);
  return Number.isFinite(value) && value > 0 ? Math.min(Math.floor(value), 50) : 10;
}

function toResults(items, limit) {
  const results = [];
  for (const item of items) {
    const id = idOf(item);
    if (!id) continue;
    results.push({ ref: refOf(id), text: itemText(item, id) });
    if (results.length >= limit) break;
  }
  return results;
}

async function search(query, options, ctx) {
  const started = Date.now();
  try {
    if (options?.signal?.aborted) throw new Error('检索已取消');
    const keyword = flat(query);
    if (!keyword) throw new Error('查询关键词不能为空');
    const data = payload(await ctx.mcp.call(SEARCH_TOOL, { query: keyword }));
    const items = findItems(data);
    const results = toResults(items, recallLimit(options));
    if (items.length > 0 && results.length === 0) {
      throw new Error('上游搜索结果缺少可定位的文件编号');
    }
    return { ok: true, latencyMs: Date.now() - started, results };
  } catch (error) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      error: { kind: 'api', message: flat(error?.message) || '检索失败' }
    };
  }
}

function parseRef(address) {
  const match = /^file=(.+)$/.exec(String(address ?? ''));
  if (!match) throw coded('文件地址格式应为 file=<编号>', 'OBJECT_INVALID_REF');
  let id;
  try {
    id = decodeURIComponent(match[1]).trim();
  } catch {
    throw coded('文件编号编码无效', 'OBJECT_INVALID_REF');
  }
  if (!id) throw coded('文件编号不能为空', 'OBJECT_INVALID_REF');
  return id;
}

function readError(error) {
  if (['OBJECT_NOT_FOUND', 'OBJECT_AUTH_REQUIRED', 'OBJECT_INVALID_REF'].includes(error?.code)) {
    return error;
  }
  const message = flat(error?.message) || '读取文件失败';
  if (/未找到|找不到|不存在|no such|not found/i.test(message)) {
    return coded(message, 'OBJECT_NOT_FOUND');
  }
  if (/unauthor|forbidden|401|403|鉴权|认证|登录/i.test(message)) {
    return coded(message, 'OBJECT_AUTH_REQUIRED');
  }
  return coded(message, 'OBJECT_UPSTREAM_ERROR');
}

function isEmptyData(data) {
  if (data == null || data === '') return true;
  if (Array.isArray(data)) return data.length === 0;
  return typeof data === 'object' && Object.keys(data).length === 0;
}

async function getFile(ctx, id) {
  let data;
  try {
    data = payload(await ctx.mcp.call(GET_TOOL, { id }));
  } catch (error) {
    throw readError(error);
  }
  if (isEmptyData(data)) throw coded('该编号的文件不存在', 'OBJECT_NOT_FOUND');
  return data;
}

export async function resolve(address, context, ctx) {
  const id = parseRef(address);
  if (context?.signal?.aborted) throw new Error('读取已取消');
  const data = await getFile(ctx, id);
  return { type: 'file', data };
}

export const engine = {
  id: ENGINE_ID,
  group: 'gateway.search',
  name: 'contivo-actuary',
  displayName: 'Contivo 精算师 · 保险监管制度',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['偿付能力监管规则', '分红险精算规定', '保险资金运用管理办法']
    }
  ],
  runtime: {
    kind: 'search',
    search
  }
};
