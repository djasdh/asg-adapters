const ADAPTER = 'eli5-park-adventures-5dd42fd5';
const REF_RE = /^park=([A-Za-z0-9][A-Za-z0-9._-]*)$/;

function fail(message, code) {
  const err = new Error(message);
  if (code) err.code = code;
  throw err;
}

function authCode(text) {
  return /401|403|unauthor|auth required|forbidden/i.test(text) ? 'OBJECT_AUTH_REQUIRED' : 'UPSTREAM_ERROR';
}

function readResult(r) {
  if (!r) fail('上游无响应', 'UPSTREAM_ERROR');
  if (r.isError) {
    const text = Array.isArray(r.content) ? r.content.map(c => c?.text ?? '').join(' ') : '';
    fail(text || '上游工具调用失败', authCode(text));
  }
  if (r.structuredContent && typeof r.structuredContent === 'object') return r.structuredContent;
  const text = Array.isArray(r.content)
    ? r.content.find(c => typeof c?.text === 'string')?.text
    : '';
  if (!text) fail('上游返回为空', 'UPSTREAM_ERROR');
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

function toArray(payload) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') return [];
  for (const key of ['results', 'items', 'parks', 'adventures']) {
    if (Array.isArray(payload[key])) return payload[key];
  }
  const data = payload.data;
  if (Array.isArray(data)) return data;
  if (data && typeof data === 'object') return toArray(data);
  return [];
}

function normalizeId(raw) {
  const idd = raw ?? '';
  if (typeof idd === 'number') return String(idd);
  const iddText = String(idd).trim();
  const direct = /park=([^&\s]+)/.exec(iddText) || /([^/?#]+)\/?$/.exec(iddText);
  if (!direct) return '';
  try {
    return decodeURIComponent(direct[1]).trim();
  } catch {
    return direct[1].trim();
  }
}

function idFrom(item) {
  if (!item || typeof item !== 'object') return '';
  const raw = item.id ?? item.slug ?? item.park_id ?? item.key ?? item.ref ?? '';
  let id = normalizeId(raw);
  if (!id) id = normalizeId(item.url ?? item.link ?? '');
  return id;
}

function summarize(item) {
  const title = item.title ?? item.name ?? item.heading ?? '';
  const desc = item.summary ?? item.description ?? item.excerpt ?? item.snippet ?? '';
  const line = [title, desc].filter(Boolean).map(String).join(' — ');
  return line.replace(/\s+/g, ' ').trim();
}

function pickPark(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    fail('上游返回非对象', 'UPSTREAM_INVALID');
  }
  for (const key of ['park', 'item', 'result', 'data']) {
    const value = payload[key];
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  }
  return payload;
}

function buildCandidates(payload, limit) {
  const out = [];
  for (const item of toArray(payload)) {
    if (out.length >= limit) break;
    if (!item || typeof item !== 'object') continue;
    const id = idFrom(item);
    if (!REF_RE.test(`park=${id}`)) continue;
    out.push({ ref: `${ADAPTER}@park=${id}`, text: summarize(item) || id });
  }
  return out;
}

export async function resolve(address, { signal } = {}, ctx) {
  const match = REF_RE.exec(address);
  if (!match) fail('未知地址，应为 park=<id>', 'OBJECT_INVALID_REF');
  try {
    const payload = readResult(await ctx.mcp.call('eli5_park_get', { id: match[1] }, { signal }));
    const park = pickPark(payload);
    if (!Object.keys(park).length) fail('未找到指定 Park', 'OBJECT_NOT_FOUND');
    return { type: 'park', data: park };
  } catch (err) {
    if (err.code) throw err;
    throw Object.assign(new Error(err?.message || '读取失败'), { code: authCode(err?.message || '') });
  }
}

export const engine = {
  id: 'gateway.search:eli5-park',
  group: 'gateway.search',
  name: 'eli5-park',
  displayName: 'ELI5 Park',
  capabilities: () => [
    { category: 'general', requiresQuery: true, examples: ['why is the sky blue'] }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const q = typeof query === 'string' ? query.trim() : '';
        if (!q) fail('查询不能为空');
        const limit = Number.isInteger(options?.recallLimit) && options.recallLimit > 0 ? options.recallLimit : 5;
        const payload = readResult(await ctx.mcp.call('eli5_park_search', { query: q, limit }, { signal: options?.signal }));
        const results = buildCandidates(payload, limit);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (err) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: err?.message || '搜索失败' }
        };
      }
    }
  }
};
