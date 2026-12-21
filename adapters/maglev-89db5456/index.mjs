const ADAPTER_ID = 'maglev-89db5456';
const SEARCH_ENGINE_ID = 'gateway.search:maglev-89db5456';
const DEFAULT_LIMIT = 5;
const MAX_LIMIT = 10;

function authRequired() {
  return Object.assign(
    new Error('Maglev 需要有效的 API Key 或 OAuth 授权'),
    { code: 'OBJECT_AUTH_REQUIRED' }
  );
}

function isAuthMessage(message) {
  return /unauthori[sz]ed|forbidden|authentication|oauth|api key|bearer|401|403|invalid token|missing token/i.test(
    String(message ?? '')
  );
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function toolName(item) {
  if (!isObject(item)) return '';
  if (typeof item.name === 'string') return item.name;
  if (typeof item.tool === 'string') return item.tool;
  return '';
}

function normalizeTool(item) {
  if (!isObject(item)) return null;
  const name = toolName(item);
  if (!name) return null;
  return { ...item, name };
}

function readPayload(result) {
  const structured = result?.structuredContent;
  if (structured !== undefined && structured !== null) return structured;

  const content = Array.isArray(result?.content) ? result.content : [];
  const text = content
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();

  if (!text) throw new Error('Maglev 返回为空');
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('Maglev 返回不是可解析的 JSON');
  }
}

function toolsFrom(payload) {
  if (Array.isArray(payload)) return payload;
  if (!isObject(payload)) throw new Error('find_tools 响应格式无法识别');

  const listKey = ['tools', 'results', 'items'].find((key) => Array.isArray(payload[key]));
  if (listKey) return payload[listKey];
  if (toolName(payload)) return [payload];

  throw new Error('find_tools 响应中缺少工具列表');
}

function toolErrorMessage(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  const text = content
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
  return text.slice(0, 500) || '未知错误';
}

async function callFind(query, limit, ctx) {
  let response;
  try {
    response = await ctx.mcp.call('maglev_find_tools', { query, limit });
  } catch (error) {
    if (isAuthMessage(error?.message)) throw authRequired();
    throw error;
  }

  if (response?.isError) {
    const message = toolErrorMessage(response);
    if (isAuthMessage(message)) throw authRequired();
    throw new Error(`Maglev find_tools 失败：${message}`);
  }

  return toolsFrom(readPayload(response)).map(normalizeTool).filter(Boolean);
}

function parseRef(address) {
  const match = /^tool=([^@\s]+)$/.exec(String(address ?? ''));
  if (!match) return null;
  try {
    return decodeURIComponent(match[1]) || null;
  } catch {
    return null;
  }
}

function makeRef(name) {
  return `${ADAPTER_ID}@tool=${encodeURIComponent(name)}`;
}

function clean(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function priceText(tool) {
  const value = tool.price ?? tool.cost ?? tool.pricing;
  if (value == null) return '';
  const text = typeof value === 'object' ? JSON.stringify(value) : String(value);
  return text ? `价格 ${clean(text).slice(0, 120)}` : '';
}

function describeTool(tool) {
  const description = typeof tool.description === 'string' ? clean(tool.description) : '';
  return clean([tool.name, description, priceText(tool)].filter(Boolean).join(' — ')).slice(0, 500);
}

function limitOf(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return DEFAULT_LIMIT;
  return Math.min(MAX_LIMIT, Math.max(1, Math.floor(number)));
}

export async function resolve(address, context, ctx) {
  const name = parseRef(address);
  if (!name) {
    throw Object.assign(new Error('未知地址，应为 tool=<工具名称>'), {
      code: 'OBJECT_INVALID_REF'
    });
  }

  const tools = await callFind(name, MAX_LIMIT, ctx);
  const found = tools.find((tool) => tool.name === name);
  if (!found) {
    throw Object.assign(new Error(`未找到工具：${name}`), {
      code: 'OBJECT_NOT_FOUND'
    });
  }

  return { type: 'tool', data: found };
}

export const engine = {
  id: SEARCH_ENGINE_ID,
  group: 'gateway.search',
  name: ADAPTER_ID,
  displayName: 'Maglev 工具目录',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['公司财报 SEC filing 数据', '比特币价格行情', '美股股票报价']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const startedAt = Date.now();
      try {
        const text = typeof query === 'string' ? query.trim() : '';
        if (!text) throw new Error('查询不能为空');

        const limit = limitOf(options?.recallLimit);
        const tools = await callFind(text, limit, ctx);
        const results = tools.slice(0, limit).map((tool) => ({
          ref: makeRef(tool.name),
          text: describeTool(tool)
        }));

        return { ok: true, latencyMs: Date.now() - startedAt, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - startedAt,
          error: { kind: 'api', message: error?.message || 'Maglev 工具目录查询失败' }
        };
      }
    }
  }
};
