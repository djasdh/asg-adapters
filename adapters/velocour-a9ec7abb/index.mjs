const ADAPTER_ID = 'velocour-a9ec7abb';
const LIST_ADDRESS = 'delivery-list=all';

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object';
}

function isTextBlock(block) {
  return Boolean(block) && block.type === 'text' && typeof block.text === 'string';
}

function resultText(result) {
  const blocks = Array.isArray(result?.content) ? result.content : [];
  const texts = blocks.filter(isTextBlock).map((block) => block.text);
  if (texts.length > 0) return texts.join('\n').trim();
  if (result?.structuredContent != null) return JSON.stringify(result.structuredContent);
  return '';
}

function payloadOf(result) {
  if (result.structuredContent != null) return result.structuredContent;
  const text = resultText(result);
  if (!text) throw fail('Velocour 返回为空');
  try {
    return JSON.parse(text);
  } catch {
    throw fail('Velocour 返回不是可解析的 JSON');
  }
}

function upstreamError(result) {
  const detail = resultText(result).replace(/\s+/g, ' ').slice(0, 300);
  const lower = detail.toLowerCase();
  if (/(401|403|unauthor|forbidden|invalid.*(key|token)|api key)/.test(lower)) {
    return fail('Velocour 要求有效的 API 凭据', 'OBJECT_AUTH_REQUIRED');
  }
  if (/(404|not found|does not exist|no such)/.test(lower)) {
    return fail('Velocour 中未找到该对象', 'OBJECT_NOT_FOUND');
  }
  return fail(`Velocour 工具调用失败${detail ? `：${detail}` : ''}`);
}

async function callUpstream(ctx, tool, args, signal) {
  const options = signal ? { signal } : undefined;
  const result = await ctx.mcp.call(tool, args, options);
  if (!isPlainObject(result)) throw fail('Velocour 无响应');
  if (result.isError) throw upstreamError(result);
  return payloadOf(result);
}

function preferredArray(value) {
  const keys = ['deliveries', 'items', 'results', 'data', 'records'];
  for (const key of keys) {
    if (Array.isArray(value[key])) return value[key];
  }
  return null;
}

function findArray(value, depth = 0) {
  if (Array.isArray(value)) return value;
  if (!isPlainObject(value) || depth >= 3) return null;
  const direct = preferredArray(value);
  if (direct) return direct;
  for (const child of Object.values(value)) {
    const found = findArray(child, depth + 1);
    if (found) return found;
  }
  return null;
}

function scalarId(value) {
  if (typeof value === 'string' && value.trim()) return value.trim();
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return null;
}

function idOf(row) {
  if (!isPlainObject(row)) return null;
  const keys = ['id', 'deliveryId', 'delivery_id', 'uuid'];
  for (const key of keys) {
    const id = scalarId(row[key]);
    if (id) return id;
  }
  return null;
}

function oneLine(value) {
  const text = JSON.stringify(value);
  return (text ?? String(value)).replace(/\s+/g, ' ').slice(0, 2000);
}

function refOf(id) {
  return `${ADAPTER_ID}@delivery=${encodeURIComponent(id)}`;
}

function itemsOf(rows) {
  const items = [];
  for (const row of rows) {
    const id = idOf(row);
    if (id) items.push({ ref: refOf(id), text: oneLine(row) });
  }
  return items;
}

async function listRows(ctx, signal) {
  const payload = await callUpstream(ctx, 'list_deliveries', {}, signal);
  const rows = findArray(payload);
  if (!rows) throw fail('Velocour 列表响应中未找到配送单数组');
  return rows;
}

function decodeId(raw) {
  try {
    return decodeURIComponent(raw);
  } catch {
    throw fail('配送单标识编码无效', 'OBJECT_INVALID_REF');
  }
}

export async function resolve(address, { signal }, ctx) {
  const matched = /^delivery=(.+)$/.exec(address);
  if (matched) {
    const id = decodeId(matched[1]);
    const data = await callUpstream(ctx, 'get_delivery', { id }, signal);
    return { type: 'delivery', data };
  }
  if (address === LIST_ADDRESS) {
    const rows = await listRows(ctx, signal);
    return { type: 'delivery-list', data: { items: itemsOf(rows) } };
  }
  throw fail('未知的 Velocour 对象地址', 'OBJECT_INVALID_REF');
}

function tokensOf(query) {
  return String(query ?? '').trim().toLowerCase().split(/\s+/).filter(Boolean);
}

function matches(row, tokens) {
  if (tokens.length === 0) return true;
  const text = oneLine(row).toLowerCase();
  return tokens.every((token) => text.includes(token));
}

function normalizeLimit(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return 10;
  return Math.min(Math.floor(number), 50);
}

function messageOf(error) {
  return error instanceof Error ? error.message : 'Velocour 调用失败';
}

export const engine = {
  id: 'gateway.search:velocour',
  group: 'gateway.search',
  name: 'velocour',
  displayName: 'Velocour 配送搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['pending delivery', '配送单状态']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const rows = await listRows(ctx, options?.signal);
        const tokens = tokensOf(query);
        const limit = normalizeLimit(options?.recallLimit);
        const results = [];
        for (const row of rows) {
          if (!matches(row, tokens)) continue;
          const id = idOf(row);
          if (!id) continue;
          results.push({ ref: refOf(id), text: oneLine(row) });
          if (results.length >= limit) break;
        }
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: messageOf(error) }
        };
      }
    }
  }
};
