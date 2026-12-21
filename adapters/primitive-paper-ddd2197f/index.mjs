const ADAPTER_ID = 'primitive-paper-ddd2197f';
const KINDS = new Set(['document', 'sheet', 'slides', 'form', 'site', 'canvas', 'plan']);
const SIMPLE_KIND = { document: 'document', slides: 'slide', form: 'form' };

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function oneLine(...parts) {
  return parts
    .filter((part) => typeof part === 'string' && part.trim())
    .join(' · ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  const part = content.find((entry) => entry && typeof entry.text === 'string');
  if (part) return part.text;
  const message = result?.error?.message;
  return typeof message === 'string' ? message : '';
}

function upstreamError(message) {
  const text = oneLine(message) || '上游调用失败';
  let code = 'OBJECT_UNAVAILABLE';
  if (/auth|unauthor|login|sign.?in/i.test(text)) code = 'OBJECT_AUTH_REQUIRED';
  else if (/not.?found|unknown|missing|404/i.test(text)) code = 'OBJECT_NOT_FOUND';
  return fail(text, code);
}

function parseToolResult(result) {
  if (result?.isError) throw upstreamError(extractText(result));
  const structured = result?.structuredContent;
  if (structured !== undefined && structured !== null) return structured;
  const text = extractText(result);
  if (!text.trim()) throw fail('上游返回空结果', 'OBJECT_NOT_FOUND');
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

async function callTool(ctx, name, args) {
  return parseToolResult(await ctx.mcp.call(name, args));
}

function safeDecode(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return '';
  }
}

function parseRef(address) {
  const simple = /^(document|form|slide)=(.+)$/.exec(address);
  if (simple) {
    const id = safeDecode(simple[2]);
    if (!id) throw fail('未知地址', 'OBJECT_INVALID_REF');
    return { type: simple[1], kind: simple[1] === 'slide' ? 'slides' : simple[1], id };
  }
  const generic = /^paper=([^/]+)\/(.+)$/.exec(address);
  if (generic) {
    const kind = safeDecode(generic[1]);
    const id = safeDecode(generic[2]);
    if (!KINDS.has(kind) || !id) throw fail('未知地址', 'OBJECT_INVALID_REF');
    return { type: 'paper', kind, id };
  }
  throw fail('未知地址', 'OBJECT_INVALID_REF');
}

export async function resolve(address, _meta, ctx) {
  const ref = parseRef(String(address ?? ''));
  const data = await callTool(ctx, 'open', { kind: ref.kind, id: ref.id });
  if (!data || typeof data !== 'object') throw fail('对象不存在', 'OBJECT_NOT_FOUND');
  return { type: ref.type, data };
}

function normalizeKind(value) {
  const kind = String(value ?? '').toLowerCase();
  return KINDS.has(kind) ? kind : null;
}

function makeRef(record) {
  const item = record?.item ?? record;
  if (!item) return null;
  const kind = normalizeKind(item.kind ?? item.type);
  if (!kind || !item.id) return null;
  const id = encodeURIComponent(String(item.id));
  const simple = SIMPLE_KIND[kind];
  return simple
    ? `${ADAPTER_ID}@${simple}=${id}`
    : `${ADAPTER_ID}@paper=${kind}/${id}`;
}

function buildCandidate(record) {
  const ref = makeRef(record);
  if (!ref) return null;
  const item = record?.item ?? record;
  const text = oneLine(item.title ?? item.name, item.description ?? item.snippet, item.url);
  return { ref, text: text || ref };
}

function extractResults(payload) {
  if (Array.isArray(payload)) return payload;
  const data = payload && typeof payload === 'object' ? payload : {};
  const candidates = [data.items, data.results, data.matches, data.data?.items, data.data?.results];
  return candidates.find(Array.isArray) ?? [];
}

export const engine = {
  id: `gateway.search:${ADAPTER_ID}`,
  group: 'gateway.search',
  name: ADAPTER_ID,
  displayName: 'primitive paper',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['house build plan', 'budget sheet']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      const q = String(query ?? '').trim();
      if (!q) {
        return { ok: false, latencyMs: 0, error: { kind: 'api', message: 'query 不能为空' } };
      }
      try {
        const payload = await callTool(ctx, 'find', { query: q });
        const recall = Number(options?.recallLimit);
        const limit = Number.isFinite(recall) && recall > 0 ? Math.floor(recall) : Infinity;
        const results = extractResults(payload).map(buildCandidate).filter(Boolean).slice(0, limit);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: oneLine(error?.message) || '搜索失败' }
        };
      }
    }
  }
};
