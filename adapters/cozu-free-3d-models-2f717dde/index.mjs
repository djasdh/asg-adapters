const ADAPTER_ID = 'cozu-free-3d-models-2f717dde';
const ENGINE_ID = `gateway.search:${ADAPTER_ID}`;
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const REF_RE = /^model=([A-Za-z0-9][A-Za-z0-9._-]*)$/;

function fail(message, code) {
  return Object.assign(new Error(message), code ? { code } : {});
}

function oneLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function decodeResult(r) {
  if (r?.isError) {
    const message = oneLine(r?.content?.[0]?.text);
    if (/^No model/i.test(message)) throw fail('未找到该模型', 'OBJECT_NOT_FOUND');
    throw fail(message || 'Cozu 读取失败');
  }
  if (r?.structuredContent && typeof r.structuredContent === 'object') {
    return r.structuredContent;
  }
  const text = r?.content?.[0]?.text;
  if (typeof text !== 'string') throw fail('Cozu 返回格式异常');
  try {
    return JSON.parse(text);
  } catch {
    throw fail('Cozu 返回内容不是有效 JSON');
  }
}

function toSearchResult(item) {
  if (!item || typeof item.id !== 'string' || !ID_RE.test(item.id)) return null;
  const formats = Array.isArray(item.formats) ? item.formats.join('/') : '';
  const parts = [item.title, item.summary, item.category, formats, item.page];
  const text = oneLine(parts.filter(Boolean).join(' · '));
  if (!text) return null;
  return { ref: `${ADAPTER_ID}@model=${item.id}`, text };
}

export async function resolve(address, { signal, version }, ctx) {
  const match = REF_RE.exec(address);
  if (!match) throw fail('未知地址', 'OBJECT_INVALID_REF');
  const r = await ctx.mcp.call('cozu_get_asset', { id: match[1] }, { signal });
  const data = decodeResult(r);
  if (!data || data.id !== match[1]) throw fail('未找到该模型', 'OBJECT_NOT_FOUND');
  return { type: 'model', data };
}

export const engine = {
  id: ENGINE_ID,
  group: 'gateway.search',
  name: 'cozu',
  displayName: 'Cozu 免费 3D 模型',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['semi truck', 'rigged vehicle']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const opts = options ?? {};
        const requested = Number.parseInt(opts.recallLimit, 10) || 10;
        const limit = Math.min(Math.max(requested, 1), 50);
        const r = await ctx.mcp.call(
          'cozu_search_assets',
          { query: String(query ?? '').trim(), limit },
          { signal: opts.signal }
        );
        const data = decodeResult(r);
        const list = Array.isArray(data?.results) ? data.results : [];
        const results = list.map(toSearchResult).filter(Boolean);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (err) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: oneLine(err?.message) || 'Cozu 搜索失败' }
        };
      }
    }
  }
};
