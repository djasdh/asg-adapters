const ADAPTER_ID = 'dacrel-droit-fran-ais-ue-date-et-v-r-210433a6';

const TOOL_SEARCH = 'dacrel_search_law';
const TOOL_DOCUMENTS = 'dacrel_documents_batch';
const TOOL_VERIFY = 'dacrel_verify_citations';

const ROW_KEYS = ['documents', 'results', 'items', 'hits', 'verifications', 'citations'];
const DEFAULT_SEARCH_LIMIT = 8;
const MAX_SEARCH_LIMIT = 50;

function withCode(code, message) {
  return Object.assign(new Error(message), { code });
}

function invalidRef(message) {
  return withCode('OBJECT_INVALID_REF', message);
}

function takeText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  const item = content.find(part => part && part.type === 'text' && typeof part.text === 'string');
  return item ? item.text : '';
}

function looksLikeAuth(text) {
  return /(?:oauth|unauthori[sz]ed|forbidden|credential|api[_ -]?key|\b401\b|\b403\b|\bauth(?:entication|orization)?\b)/i.test(text);
}

function looksLikeMissing(text) {
  return /(?:not found|introuvable|unknown doc|no document|\b404\b)/i.test(text);
}

function classifyMessage(text) {
  if (looksLikeAuth(text)) return 'OBJECT_AUTH_REQUIRED';
  if (looksLikeMissing(text)) return 'OBJECT_NOT_FOUND';
  return 'UPSTREAM_ERROR';
}

function structured(result, label) {
  if (result?.isError) {
    const detail = takeText(result).trim() || '上游未返回错误说明';
    throw withCode(classifyMessage(detail), `${label}失败：${detail}`);
  }
  if (result?.structuredContent != null) return result.structuredContent;

  const text = takeText(result).trim();
  if (!text) throw new Error(`${label}失败：上游响应为空`);
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${label}失败：上游响应不是 JSON`);
  }
}

function decodeRefValue(raw) {
  try {
    return decodeURIComponent(raw);
  } catch {
    throw invalidRef('对象地址编码无效');
  }
}

function objectPart(address) {
  if (typeof address !== 'string' || !address) throw invalidRef('对象地址无效');
  const at = address.indexOf('@');
  if (at < 0) return address;
  if (address.slice(0, at) !== ADAPTER_ID) throw invalidRef('对象不属于本适配器');
  return address.slice(at + 1);
}

function lawIdFromPart(part) {
  const id = decodeRefValue(part.slice(4));
  if (!/^[^\s/?#]{1,300}$/.test(id)) throw invalidRef('法律文献 doc_id 无效');
  return id;
}

function citationFromPart(part) {
  const text = decodeRefValue(part.slice(9));
  if (!text.trim() || text.length > 2000 || /[\u0000-\u001f\u007f]/.test(text)) {
    throw invalidRef('法律引文无效');
  }
  return text;
}

function asRows(payload, keys) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') return null;

  for (const key of keys) {
    if (Array.isArray(payload[key])) return payload[key];
  }
  if (payload.data && typeof payload.data === 'object') return asRows(payload.data, keys);
  return null;
}

function docIdOf(row) {
  if (!row || typeof row !== 'object') return '';
  const value = row.doc_id ?? row.docId ?? row.id;
  if (typeof value === 'string' || typeof value === 'number') return String(value).trim();
  return '';
}

function pickSingle(payload, keys, match) {
  const rows = asRows(payload, keys);
  if (!rows) {
    if (!payload || typeof payload !== 'object') throw new Error('上游响应格式无效');
    return payload;
  }
  if (rows.length === 0) throw withCode('OBJECT_NOT_FOUND', '上游未找到对应记录');

  const hit = match ? rows.find(match) : rows[0];
  if (!hit) throw withCode('OBJECT_NOT_FOUND', '上游响应中没有匹配的记录');
  return hit;
}

function cleanText(value) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

function clipText(text, max = 900) {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function rowText(row) {
  const fields = [row.title, row.excerpt, row.snippet, row.text, row.source, row.date];
  return clipText(fields.map(cleanText).filter(Boolean).join(' — '));
}

function normalizeLimit(value) {
  if (!Number.isFinite(value) || value <= 0) return DEFAULT_SEARCH_LIMIT;
  return Math.min(Math.floor(value), MAX_SEARCH_LIMIT);
}

function normalizeSearch(payload, limit) {
  const rows = asRows(payload, ['results', 'items', 'documents', 'hits']);
  if (!rows) throw new Error('搜索响应缺少结果数组');

  const output = [];
  for (const row of rows) {
    if (output.length >= limit) break;
    const id = docIdOf(row);
    if (!id) continue;
    const text = rowText(row) || id;
    output.push({
      ref: `${ADAPTER_ID}@law=${encodeURIComponent(id)}`,
      text
    });
  }
  return output;
}

function searchError(error) {
  const message = error instanceof Error ? error.message : String(error || '未知错误');
  if (error?.code === 'OBJECT_AUTH_REQUIRED' || looksLikeAuth(message)) {
    return { kind: 'auth', message };
  }
  if (error?.code === 'OBJECT_INVALID_REF') {
    return { kind: 'invalid', message };
  }
  return { kind: 'api', message };
}

export async function resolve(address, _options, ctx) {
  const part = objectPart(address);

  if (part.startsWith('law=')) {
    const id = lawIdFromPart(part);
    const result = await ctx.mcp.call(TOOL_DOCUMENTS, { doc_ids: [id] });
    const payload = structured(result, '法律文献读取');
    const record = pickSingle(payload, ROW_KEYS, row => docIdOf(row) === id);
    return { type: 'law', data: record };
  }

  if (part.startsWith('citation=')) {
    const citation = citationFromPart(part);
    const result = await ctx.mcp.call(TOOL_VERIFY, { citations: [citation] });
    const payload = structured(result, '法律引文核验');
    const record = pickSingle(payload, ROW_KEYS, null);
    return { type: 'citation', data: record };
  }

  throw invalidRef('未知的 Dacrel 对象地址');
}

export const engine = {
  id: `gateway.search:${ADAPTER_ID}`,
  group: 'gateway.search',
  name: ADAPTER_ID,
  displayName: 'Dacrel 法国与欧盟法律',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: [
        'Article 1240 du code civil',
        'RGPD consentement traitement des données',
        'BOFiP TVA taux réduit'
      ]
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const normalized = String(query ?? '').trim();
        if (!normalized) {
          return {
            ok: false,
            latencyMs: Date.now() - started,
            error: { kind: 'invalid', message: '查询不能为空' }
          };
        }

        const result = await ctx.mcp.call(TOOL_SEARCH, {
          query: normalized,
          mode: 'fast'
        });
        const payload = structured(result, '法律检索');
        const results = normalizeSearch(payload, normalizeLimit(options?.recallLimit));
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return { ok: false, latencyMs: Date.now() - started, error: searchError(error) };
      }
    }
  }
};
