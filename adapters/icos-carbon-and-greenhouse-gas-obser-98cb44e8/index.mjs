const ADAPTER_ID = 'icos-carbon-and-greenhouse-gas-obser-98cb44e8';
const UPSTREAM_SOURCE = 'icos_carbon_search_variables';
const REF_PREFIX = `${ADAPTER_ID}@carbon=`;

function upstreamMessage(result) {
  const blocks = Array.isArray(result?.content) ? result.content : [];
  const text = blocks
    .filter(block => block?.type === 'text' && typeof block.text === 'string')
    .map(block => block.text.trim())
    .filter(Boolean)
    .join(' ');
  return (text || '上游工具调用失败').slice(0, 300);
}

function parseResult(result) {
  if (result?.isError) throw new Error(upstreamMessage(result));
  if (result?.structuredContent != null) return result.structuredContent;

  for (const block of Array.isArray(result?.content) ? result.content : []) {
    if (block?.type !== 'text' || typeof block.text !== 'string') continue;
    try {
      return JSON.parse(block.text);
    } catch {
      // 继续检查后续文本块。
    }
  }
  throw new Error('上游响应不是可解析的 JSON');
}

function findArray(value, depth = 0) {
  if (Array.isArray(value)) return value;
  if (!value || typeof value !== 'object' || depth >= 3) return null;

  for (const key of ['result', 'variables', 'items', 'results', 'data']) {
    if (key in value) {
      const found = findArray(value[key], depth + 1);
      if (found) return found;
    }
  }

  const arrays = Object.values(value).filter(Array.isArray);
  return arrays.length === 1 ? arrays[0] : null;
}

function scalarText(value) {
  if (typeof value === 'string' && value.trim()) return value.trim();
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return null;
}

function idOf(item) {
  if (typeof item === 'string' || typeof item === 'number') return scalarText(item);
  if (!item || typeof item !== 'object' || Array.isArray(item)) return null;

  for (const key of ['id', 'variable_id', 'variableId', 'variable']) {
    const id = scalarText(item[key]);
    if (id) return id;
  }
  return null;
}

function encodeId(id) {
  return encodeURIComponent(id).replace(
    /[!'()*]/g,
    char => `%${char.charCodeAt(0).toString(16).toUpperCase()}`
  );
}

function decodeId(raw) {
  try {
    const id = decodeURIComponent(raw);
    if (!id.trim() || id.length > 512 || id.includes('\0')) throw new Error('invalid');
    return id;
  } catch {
    throw Object.assign(new Error('碳变量地址无效'), { code: 'OBJECT_INVALID_REF' });
  }
}

async function loadVariables(query, ctx) {
  const result = await ctx.mcp.call(UPSTREAM_SOURCE, { query });
  const payload = parseResult(result);
  const variables = findArray(payload);
  if (!variables) throw new Error('上游响应中未找到变量列表');
  return variables;
}

export async function resolve(address, { signal, version }, ctx) {
  const match = /^carbon=(.+)$/.exec(String(address ?? ''));
  if (!match) {
    throw Object.assign(new Error('未知地址'), { code: 'OBJECT_INVALID_REF' });
  }

  const id = decodeId(match[1]);
  let variables;
  try {
    variables = await loadVariables(id, ctx);
  } catch (error) {
    throw Object.assign(new Error(error?.message || '上游读取失败'), {
      code: 'OBJECT_UPSTREAM_ERROR'
    });
  }

  const item = variables.find(entry => idOf(entry) === id);
  if (!item) {
    throw Object.assign(new Error('未找到该温室气体变量'), {
      code: 'OBJECT_NOT_FOUND'
    });
  }

  const data = item && typeof item === 'object' && !Array.isArray(item) ? item : { id };
  return { type: 'carbon', data };
}

function resultText(item, id) {
  if (typeof item === 'string') return item.replace(/\s+/g, ' ').trim();
  if (!item || typeof item !== 'object' || Array.isArray(item)) return id;

  const parts = [];
  for (const key of ['title', 'name', 'label', 'description', 'summary']) {
    const value = item[key];
    if (typeof value === 'string' && value.trim()) {
      parts.push(value.replace(/\s+/g, ' ').trim());
    }
  }
  return [...new Set(parts)].join(' — ') || id;
}

function recallLimit(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return 10;
  return Math.min(50, Math.floor(number));
}

export const engine = {
  id: `gateway.search:${ADAPTER_ID}`,
  group: 'gateway.search',
  name: 'icos-carbon-variables',
  displayName: 'ICOS 温室气体变量检索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['methane', 'carbon dioxide flux', 'ch4']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const text = String(query ?? '').trim();
        if (!text) {
          return {
            ok: false,
            latencyMs: Date.now() - started,
            error: { kind: 'api', message: '查询不能为空' }
          };
        }

        const variables = await loadVariables(text, ctx);
        const limit = recallLimit(options?.recallLimit);
        const results = [];
        const seen = new Set();

        for (const item of variables) {
          const id = idOf(item);
          if (!id || seen.has(id)) continue;
          seen.add(id);
          results.push({
            ref: REF_PREFIX + encodeId(id),
            text: resultText(item, id)
          });
          if (results.length >= limit) break;
        }

        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: error?.message || '上游搜索失败' }
        };
      }
    }
  }
};
