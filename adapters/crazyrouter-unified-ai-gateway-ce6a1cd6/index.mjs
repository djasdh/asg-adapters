const ADAPTER_ID = 'crazyrouter-unified-ai-gateway-ce6a1cd6';
const PAGE_SIZE = 100;
const MAX_PAGES = 50;

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function firstLine(value) {
  return String(value ?? '').split(/\r?\n/)[0].trim().slice(0, 300);
}

function isAuthText(text) {
  return /(api[\s_-]*key|unauthori[sz]ed|forbidden|invalid.{0,20}(token|key)|credential|401|403)/i.test(text);
}

function mapThrown(error) {
  const message = firstLine(error?.message ?? error);
  if (isAuthText(message)) {
    return fail(`Crazyrouter 需要有效的 API Key：${message || '未授权'}`, 'OBJECT_AUTH_REQUIRED');
  }
  return fail(`Crazyrouter 上游调用失败：${message || '未知错误'}`);
}

function upstreamError(result) {
  const text = firstLine(result?.content?.find?.((item) => item.type === 'text')?.text ?? '工具返回错误');
  if (isAuthText(text)) {
    return fail(`Crazyrouter 需要有效的 API Key：${text}`, 'OBJECT_AUTH_REQUIRED');
  }
  return fail(`Crazyrouter 上游读取失败：${text}`);
}

async function callTool(tool, args, ctx, signal) {
  let result;
  try {
    result = await ctx.mcp.call(tool, args, { signal });
  } catch (error) {
    throw mapThrown(error);
  }
  if (result?.isError) throw upstreamError(result);
  return result;
}

function parsePayload(result) {
  const structured = result?.structuredContent;
  if (structured && typeof structured === 'object') return structured;
  const text = result?.content?.find?.((item) => item.type === 'text')?.text;
  if (!text) throw fail('Crazyrouter 上游返回空结果');
  try {
    return JSON.parse(text);
  } catch {
    throw fail('Crazyrouter 上游返回无法解析的内容');
  }
}

function modelIds(payload) {
  let list = payload;
  if (payload && !Array.isArray(payload)) {
    list = payload.models ?? payload.items ?? payload.data ?? payload.results;
  }
  if (!Array.isArray(list)) throw fail('Crazyrouter list_models 响应缺少模型数组');
  const ids = [];
  for (const entry of list) {
    let value = entry;
    if (entry && typeof entry === 'object') value = entry.id ?? entry.model ?? entry.model_id;
    if (typeof value === 'string' && value.trim()) ids.push(value);
  }
  return ids;
}

function nextOffset(payload, offset, count) {
  if (payload && !Array.isArray(payload)) {
    if (typeof payload.next_offset === 'number' && Number.isFinite(payload.next_offset)) {
      return payload.next_offset;
    }
    if (payload.next_offset === null) return null;
    if (typeof payload.total === 'number' && Number.isFinite(payload.total)) {
      const consumed = offset + count;
      return consumed < payload.total ? consumed : null;
    }
  }
  return null;
}

async function fetchModelsPage(query, offset, ctx, signal) {
  const args = { offset, limit: PAGE_SIZE };
  if (query) args.query = query;
  const payload = parsePayload(await callTool('list_models', args, ctx, signal));
  const ids = modelIds(payload);
  return { ids, next: nextOffset(payload, offset, ids.length) };
}

async function scanCatalog(id, query, ctx, signal) {
  let offset = 0;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const { ids, next } = await fetchModelsPage(query, offset, ctx, signal);
    if (ids.includes(id)) return true;
    if (next === null || !Number.isFinite(next) || next <= offset || ids.length === 0) return false;
    offset = next;
  }
  throw fail('Crazyrouter 模型目录分页超出上限');
}

async function findModel(id, ctx, signal) {
  if (await scanCatalog(id, id, ctx, signal)) return true;
  return scanCatalog(id, '', ctx, signal);
}

function parseModelAddress(address) {
  const match = /^model=([^&]+)$/.exec(address);
  if (!match) throw fail('未知地址，应为 model=<模型ID>', 'OBJECT_INVALID_REF');
  let id;
  try {
    id = decodeURIComponent(match[1]);
  } catch {
    throw fail('模型 ID 编码无效', 'OBJECT_INVALID_REF');
  }
  if (!id || id.length > 512) throw fail('模型 ID 无效', 'OBJECT_INVALID_REF');
  return id;
}

export async function resolve(address, { signal }, ctx) {
  const id = parseModelAddress(address);
  const found = await findModel(id, ctx, signal);
  if (!found) throw fail(`未找到可访问的模型：${id}`, 'OBJECT_NOT_FOUND');
  return { type: 'model', data: { id } };
}

export const engine = {
  id: 'gateway.search:crazyrouter-unified-ai-gateway-ce6a1cd6',
  group: 'gateway.search',
  name: 'crazyrouter',
  displayName: 'Crazyrouter 模型搜索',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: ['gpt-4o-mini', 'claude', 'deepseek']
  }],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const keyword = String(query ?? '').trim();
        if (!keyword) {
          return { ok: false, latencyMs: Date.now() - started, error: { kind: 'api', message: '查询不能为空' } };
        }
        const rawLimit = Number(options?.recallLimit);
        const limit = Number.isFinite(rawLimit) && rawLimit > 0
          ? Math.min(PAGE_SIZE, Math.max(1, Math.floor(rawLimit)))
          : 10;
        const result = await callTool(
          'list_models',
          { query: keyword, offset: 0, limit },
          ctx,
          options?.signal
        );
        const ids = modelIds(parsePayload(result)).slice(0, limit);
        const results = ids.map((id) => ({
          ref: `${ADAPTER_ID}@model=${encodeURIComponent(id)}`,
          text: `模型 ${id.replace(/[\r\n]+/g, ' ')}`
        }));
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: firstLine(error?.message ?? '搜索失败') || '搜索失败' }
        };
      }
    }
  }
};
