const ADAPTER = 'io-github-mrfentmen-tvdb-acedfdd8';
const REF_PREFIX = `${ADAPTER}@tv-show=`;
const AUTH_RE = /api[\s_-]?key|unauthori[sz]ed|forbidden|\b401\b|\b403\b|invalid[^\n]*(?:key|token)|missing[^\n]*(?:key|token)|credential|authentication/i;
const NOT_FOUND_RE = /not found|no such|不存在|\b404\b/i;

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function messageOf(result) {
  const parts = Array.isArray(result?.content) ? result.content : [];
  const text = parts
    .map((part) => (typeof part?.text === 'string' ? part.text : ''))
    .filter(Boolean)
    .join(' ')
    .trim();
  return text || '上游工具返回错误';
}

function readPayload(result) {
  if (result?.structuredContent != null) return result.structuredContent;
  const parts = Array.isArray(result?.content) ? result.content : [];
  const textPart = parts.find((part) => part?.type === 'text' && typeof part.text === 'string') ?? parts[0];
  const text = textPart?.text;
  if (typeof text !== 'string' || !text.trim()) throw new Error('上游未返回内容');
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('上游返回的文本不是 JSON');
  }
}

function errorFor(result) {
  const message = messageOf(result);
  if (AUTH_RE.test(message)) return fail('OBJECT_AUTH_REQUIRED', message);
  if (NOT_FOUND_RE.test(message)) return fail('OBJECT_NOT_FOUND', message);
  return fail('OBJECT_UPSTREAM_ERROR', message);
}

function callError(error) {
  if (error?.code === 'OBJECT_AUTH_REQUIRED' || error?.code === 'OBJECT_NOT_FOUND') return error;
  if (error?.name === 'AbortError') return fail('OBJECT_ABORTED', '请求已取消');
  const message = error?.message || '调用上游失败';
  return AUTH_RE.test(message)
    ? fail('OBJECT_AUTH_REQUIRED', message)
    : fail('OBJECT_UPSTREAM_ERROR', message);
}

function hasIdentity(value) {
  return (
    value.id != null ||
    value.tvdb_id != null ||
    value.series_id != null ||
    typeof value.name === 'string'
  );
}

function seriesOf(payload) {
  if (Array.isArray(payload)) return payload.find(isObject) ?? null;
  if (!isObject(payload)) return null;
  for (const key of ['series', 'data', 'result', 'item']) {
    const value = payload[key];
    const found = Array.isArray(value) ? value.find(isObject) : value;
    if (isObject(found) && hasIdentity(found)) return found;
  }
  return hasIdentity(payload) ? payload : null;
}

function itemsOf(payload) {
  if (Array.isArray(payload)) return payload;
  if (!isObject(payload)) return [];
  for (const box of [payload, payload.data, payload.result]) {
    if (!isObject(box)) continue;
    for (const key of ['series', 'results', 'items', 'data']) {
      if (Array.isArray(box[key])) return box[key];
    }
  }
  return [];
}

function seriesId(item) {
  const raw = item?.tvdb_id ?? item?.id ?? item?.series_id;
  const id = Number(raw);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function seriesText(item) {
  const title = item.name ?? item.title;
  if (typeof title !== 'string' || !title.trim()) return '';
  const extras = [item.year, item.overview ?? item.description]
    .filter((value) => value != null && String(value).trim())
    .map((value) => String(value));
  return [title.trim(), ...extras].join(' — ').replace(/\s+/g, ' ').trim();
}

function toSearchResult(item) {
  if (!isObject(item)) return null;
  const id = seriesId(item);
  const text = seriesText(item);
  if (!id || !text) return null;
  return { ref: `${REF_PREFIX}${id}`, text };
}

function normalizeLimit(value) {
  const n = Math.trunc(Number(value));
  if (!Number.isFinite(n) || n < 1) return 10;
  return Math.min(n, 50);
}

function kindOfError(error) {
  if (error?.name === 'AbortError') return 'aborted';
  return AUTH_RE.test(error?.message || '') ? 'auth' : 'api';
}

function failure(started, kind, message) {
  return { ok: false, latencyMs: Date.now() - started, error: { kind, message } };
}

export async function resolve(address, { signal } = {}, ctx) {
  const match = /^tv-show=(\d+)$/.exec(address);
  if (!match) throw fail('OBJECT_INVALID_REF', '未知地址，应为 tv-show=<数字 ID>');
  if (signal?.aborted) throw fail('OBJECT_ABORTED', '请求已取消');
  let result;
  try {
    result = await ctx.mcp.call('tvdb_mrfentmen_series_get', { id: Number(match[1]) });
  } catch (error) {
    throw callError(error);
  }
  if (result?.isError) throw errorFor(result);
  const data = seriesOf(readPayload(result));
  if (!data) throw fail('OBJECT_NOT_FOUND', '未找到该剧集');
  return { type: 'tv-show', data };
}

export const engine = {
  id: 'gateway.search:io-github-mrfentmen-tvdb-acedfdd8',
  group: 'gateway.search',
  name: 'tvdb',
  displayName: 'TheTVDB 剧集搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['Game of Thrones', 'Severance', 'Doctor Who']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options = {}, ctx) {
      const started = Date.now();
      const q = typeof query === 'string' ? query.trim() : '';
      if (!q) return failure(started, 'validation', '查询词不能为空');
      if (options.signal?.aborted) return failure(started, 'aborted', '搜索已取消');
      const limit = normalizeLimit(options.recallLimit);
      let result;
      try {
        result = await ctx.mcp.call('tvdb_mrfentmen_series_search', { query: q, limit });
      } catch (error) {
        return failure(started, kindOfError(error), error?.message || '调用上游失败');
      }
      if (result?.isError) {
        const message = messageOf(result);
        return failure(started, AUTH_RE.test(message) ? 'auth' : 'api', message);
      }
      let payload;
      try {
        payload = readPayload(result);
      } catch (error) {
        return failure(started, 'api', error?.message || '上游返回无法解析');
      }
      const results = itemsOf(payload)
        .map(toSearchResult)
        .filter(Boolean)
        .slice(0, limit);
      return { ok: true, latencyMs: Date.now() - started, results };
    }
  }
};
