const ADAPTER_ID = 'filexflow-file-converter-7d82347a';
const LIST_TOOL = 'filexflow_list_conversions';
const ENGINE_NAME = ADAPTER_ID;
const ENGINE_ID = `gateway.search:${ENGINE_NAME}`;
const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 50;

function codedError(message, code) {
  return Object.assign(new Error(message), { code });
}

function toolText(result) {
  if (Array.isArray(result?.content)) {
    const item = result.content.find((part) => part?.type === 'text' && part?.text);
    if (item) return String(item.text).slice(0, 300).replace(/\s+/g, ' ').trim();
  }
  return '上游工具返回错误';
}

function readPayload(result) {
  if (result && result.structuredContent != null) return result.structuredContent;
  const text = Array.isArray(result?.content)
    ? result.content.find((part) => part?.type === 'text')?.text
    : undefined;
  if (typeof text !== 'string' || !text.trim()) {
    throw codedError('上游响应为空', 'OBJECT_INVALID_RESPONSE');
  }
  try {
    return JSON.parse(text);
  } catch {
    throw codedError('上游响应不是可解析的 JSON', 'OBJECT_INVALID_RESPONSE');
  }
}

function pickArray(payload) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') return null;
  const keys = ['conversions', 'items', 'data', 'result', 'results'];
  for (const key of keys) {
    if (Array.isArray(payload[key])) return payload[key];
  }
  return null;
}

function validateEntries(list) {
  for (const entry of list) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      throw codedError('转换目录条目格式无效', 'OBJECT_INVALID_RESPONSE');
    }
  }
  return list;
}

async function fetchConversions(ctx) {
  const result = await ctx.mcp.call(LIST_TOOL, {});
  if (result?.isError) {
    throw codedError(`读取转换目录失败：${toolText(result)}`, 'OBJECT_API_ERROR');
  }
  const list = pickArray(readPayload(result));
  if (!list) {
    throw codedError('无法从上游响应中定位转换目录数组', 'OBJECT_INVALID_RESPONSE');
  }
  return validateEntries(list);
}

function recallLimit(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_LIMIT;
  return Math.min(Math.floor(n), MAX_LIMIT);
}

function summarize(entry, ordinal) {
  const raw = JSON.stringify(entry) ?? '';
  const compact = raw.replace(/\s+/g, ' ');
  const body = compact.length > 480 ? `${compact.slice(0, 477)}...` : compact;
  return `转换目录 #${ordinal}: ${body}`;
}

function matchesAllTokens(entry, tokens) {
  const haystack = (JSON.stringify(entry) ?? '').toLowerCase();
  return tokens.every((token) => haystack.includes(token));
}

export async function resolve(address, _meta, ctx) {
  const match = /^conversion=(\d+)$/.exec(String(address));
  if (!match) {
    throw codedError('未知地址，应为 conversion=<正整数>', 'OBJECT_INVALID_REF');
  }
  const ordinal = Number(match[1]);
  if (!Number.isSafeInteger(ordinal) || ordinal < 1) {
    throw codedError('转换目录位置无效', 'OBJECT_INVALID_REF');
  }
  const list = await fetchConversions(ctx);
  if (ordinal > list.length) {
    throw codedError(`转换目录中不存在第 ${ordinal} 项，共 ${list.length} 项`, 'OBJECT_NOT_FOUND');
  }
  return {
    type: 'conversion',
    data: {
      ordinal,
      total: list.length,
      ...list[ordinal - 1]
    }
  };
}

export const engine = {
  id: ENGINE_ID,
  group: 'gateway.search',
  name: ENGINE_NAME,
  displayName: 'FilexFlow 文件转换目录',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['pdf to word', 'compress pdf', 'image to pdf']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const list = await fetchConversions(ctx);
        const tokens = String(query ?? '').toLowerCase().split(/\s+/).filter(Boolean);
        if (!tokens.length) {
          return {
            ok: false,
            latencyMs: Date.now() - started,
            error: { kind: 'api', message: '搜索词不能为空' }
          };
        }
        const limit = recallLimit(options?.recallLimit);
        const results = [];
        for (let i = 0; i < list.length && results.length < limit; i++) {
          if (!matchesAllTokens(list[i], tokens)) continue;
          results.push({
            ref: `${ADAPTER_ID}@conversion=${i + 1}`,
            text: summarize(list[i], i + 1)
          });
        }
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: error?.message || '搜索转换目录失败' }
        };
      }
    }
  }
};
