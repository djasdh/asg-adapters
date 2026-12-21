const ADAPTER_ID = 'all-ai-llc-documents-pdfs-codes-and-ad660c54';
const SOURCE_LIST = 'allai_list_paid_tools';
const CATALOG_REF = `${ADAPTER_ID}@catalog=all`;
const LIST_KEYS = ['tools', 'items', 'data', 'results', 'catalog', 'paid_tools', 'matches'];

function upstreamMessage(result) {
  const parts = Array.isArray(result?.content)
    ? result.content.filter((c) => c && c.type === 'text' && typeof c.text === 'string').map((c) => c.text)
    : [];
  return parts.join(' ').trim() || '上游调用失败';
}

function upstreamError(result) {
  const message = upstreamMessage(result);
  const auth = /api[\s_-]?key|unauthori[sz]ed|forbidden|payment|credit|quota|401|402|403/i.test(message);
  const error = new Error(message);
  if (auth) error.code = 'OBJECT_AUTH_REQUIRED';
  return error;
}

function parsePayload(result) {
  if (result && result.isError) throw upstreamError(result);
  if (result && result.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }
  const textBlock = Array.isArray(result?.content)
    ? result.content.find((c) => c && c.type === 'text' && typeof c.text === 'string')
    : undefined;
  if (!textBlock) throw new Error('上游响应为空');
  try {
    return JSON.parse(textBlock.text);
  } catch {
    throw new Error('无法解析上游响应');
  }
}

function extractList(payload) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') return [];
  for (const key of LIST_KEYS) {
    const value = payload[key];
    if (Array.isArray(value)) return value;
    if (value && typeof value === 'object') {
      for (const inner of LIST_KEYS) {
        if (Array.isArray(value[inner])) return value[inner];
      }
    }
  }
  return [];
}

function normalizeTool(entry) {
  if (!entry || typeof entry !== 'object') return null;
  const rawName = entry.name ?? entry.tool ?? entry.id ?? entry.tool_name;
  if (typeof rawName !== 'string' || !rawName.trim()) return null;
  const rawDescription = entry.description ?? entry.summary ?? entry.title ?? '';
  const rawPrice = entry.price ?? entry.price_usd ?? entry.priceUsd ?? entry.credits ?? entry.cost;
  const tool = {
    name: rawName.trim(),
    description: typeof rawDescription === 'string' ? rawDescription.trim() : '',
  };
  if (typeof rawPrice === 'string' || typeof rawPrice === 'number') tool.price = rawPrice;
  return tool;
}

async function loadTools(ctx) {
  const result = await ctx.mcp.call(SOURCE_LIST, {});
  const list = extractList(parsePayload(result));
  if (!list.length) throw new Error('上游工具目录为空或格式无法识别');
  return list.map(normalizeTool).filter(Boolean);
}

function singleLine(text, max = 400) {
  const flat = String(text ?? '').replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

function toItem(tool) {
  const text = tool.description
    ? `${tool.name} — ${singleLine(tool.description, 240)}`
    : tool.name;
  return { ref: `${ADAPTER_ID}@api=${tool.name}`, text: singleLine(text, 300) };
}

async function resolveTool(name, ctx) {
  const tools = await loadTools(ctx);
  const tool = tools.find((t) => t.name.toLowerCase() === name.toLowerCase());
  if (!tool) throw Object.assign(new Error(`未找到工具 ${name}`), { code: 'OBJECT_NOT_FOUND' });
  const data = { name: tool.name, description: tool.description };
  if (tool.price !== undefined) data.price = tool.price;
  return {
    type: 'api',
    data,
    links: { catalog: { ref: CATALOG_REF, text: '全部工具目录' } },
  };
}

async function resolveCatalog(ctx) {
  const tools = await loadTools(ctx);
  return { type: 'catalog', data: { count: tools.length, items: tools.map(toItem) } };
}

export async function resolve(address, options, ctx) {
  if (/^catalog=all$/.test(address)) return resolveCatalog(ctx);
  const match = /^api=([A-Za-z0-9_.-]+)$/.exec(address);
  if (!match) throw Object.assign(new Error('未知地址'), { code: 'OBJECT_INVALID_REF' });
  return resolveTool(match[1], ctx);
}

function tokenize(query) {
  return String(query ?? '').toLowerCase().split(/\s+/).filter(Boolean);
}

function matchesTokens(tool, tokens) {
  const haystack = `${tool.name} ${tool.description}`.toLowerCase();
  return tokens.every((token) => haystack.includes(token));
}

export const engine = {
  id: `gateway.search:${ADAPTER_ID}`,
  group: 'gateway.search',
  name: 'allai',
  displayName: 'All AI 工具目录',
  capabilities: () => [
    { category: 'general', requiresQuery: true, examples: ['pdf', 'invoice', 'excel', 'qr code'] },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const tokens = tokenize(query);
        if (!tokens.length) {
          return { ok: false, latencyMs: Date.now() - started, error: { kind: 'input', message: '查询不能为空' } };
        }
        const tools = await loadTools(ctx);
        const limit = Number.isInteger(options?.recallLimit) && options.recallLimit > 0 ? options.recallLimit : 10;
        const results = tools
          .filter((tool) => matchesTokens(tool, tokens))
          .slice(0, limit)
          .map((tool) => ({
            ref: `${ADAPTER_ID}@api=${tool.name}`,
            text: singleLine(`${tool.name}: ${tool.description || '（无描述）'}`, 400),
          }));
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: singleLine(error?.message || '搜索失败', 300) },
        };
      }
    },
  },
};
