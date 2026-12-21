const ADAPTER = 'pasal-id-indonesian-law-a81d94a5';
const LAW_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._~-]{0,199}$/;

const refOf = (type, value) => `${ADAPTER}@${type}=${value}`;

function fail(message, code) {
  throw Object.assign(new Error(message), { code });
}

function messageOf(result) {
  const parts = Array.isArray(result?.content)
    ? result.content.map(part => part?.text).filter(Boolean)
    : [];
  return parts.join(' ') || '上游工具调用失败';
}

function throwUpstream(result) {
  const message = messageOf(result);
  if (/unauthori[sz]ed|authentication|oauth|access token|login|sign[ -]?in|\b401\b|\b403\b/i.test(message)) {
    fail(`需要 Pasal.id 授权：${message}`, 'OBJECT_AUTH_REQUIRED');
  }
  if (/not[ -]?found|tidak ditemukan|\b404\b/i.test(message)) {
    fail(`对象不存在：${message}`, 'OBJECT_NOT_FOUND');
  }
  fail(`上游调用失败：${message}`, 'OBJECT_UPSTREAM_ERROR');
}

function unwrap(result) {
  if (result?.structuredContent !== undefined) return result.structuredContent;
  const text = Array.isArray(result?.content)
    ? result.content.find(part => part?.type === 'text' && typeof part.text === 'string')?.text
    : undefined;
  if (typeof text !== 'string') fail('上游返回缺少可解析内容', 'OBJECT_INVALID_RESPONSE');
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

function looksLikeParamError(result) {
  return /invalid|required|schema|parameter|argument|unknown|unexpected|validasi/i.test(messageOf(result));
}

async function fetchFirst(tool, variants, ctx, signal) {
  let last;
  for (const args of variants) {
    const options = signal ? { signal } : undefined;
    const result = await ctx.mcp.call(tool, args, options);
    if (!result?.isError) return unwrap(result);
    last = result;
    if (!looksLikeParamError(result)) break;
  }
  throwUpstream(last);
}

function ensureData(value) {
  if (value === null || value === undefined) fail('对象不存在', 'OBJECT_NOT_FOUND');
  if (typeof value !== 'object') fail('上游返回不是对象', 'OBJECT_INVALID_RESPONSE');
  if (!Array.isArray(value)) {
    if (Object.keys(value).length === 0) fail('对象不存在', 'OBJECT_NOT_FOUND');
    return value;
  }
  if (value.length === 0) fail('对象不存在', 'OBJECT_NOT_FOUND');
  return value[0];
}

function decodeCitation(raw) {
  try {
    return decodeURIComponent(raw.replace(/\+/g, ' ')).trim();
  } catch {
    fail('引证文本编码无效', 'OBJECT_INVALID_REF');
  }
}

async function resolveLaw(id, ctx, signal) {
  if (!LAW_ID_RE.test(id)) fail('法规 ID 格式无效', 'OBJECT_INVALID_REF');
  const data = ensureData(await fetchFirst('get_law', [{ law_id: id }, { id }], ctx, signal));
  return { type: 'law', data };
}

async function resolveArticle(raw, ctx, signal) {
  const match = /^([^/]+)\/([A-Za-z0-9][A-Za-z0-9._-]{0,15})$/.exec(raw);
  if (!match || !LAW_ID_RE.test(match[1])) fail('条文地址应为 法规ID/条文号', 'OBJECT_INVALID_REF');
  const lawId = match[1];
  const article = match[2];
  const variants = [
    { law_id: lawId, article },
    { law_id: lawId, article_number: article }
  ];
  const data = ensureData(await fetchFirst('get_article', variants, ctx, signal));
  return {
    type: 'article',
    data,
    links: { law: { ref: refOf('law', lawId), text: '所属法规' } }
  };
}

function citationLinks(data) {
  const lawId = typeof data.law_id === 'string'
    ? data.law_id
    : (typeof data.law?.id === 'string' ? data.law.id : null);
  if (!lawId || !LAW_ID_RE.test(lawId)) return null;
  return { law: { ref: refOf('law', lawId), text: '被引用的法规' } };
}

async function resolveCitation(raw, ctx, signal) {
  const citation = decodeCitation(raw);
  if (citation.length < 3 || citation.length > 500) fail('引证文本长度无效', 'OBJECT_INVALID_REF');
  const variants = [{ citation }, { query: citation }, { text: citation }];
  const data = ensureData(await fetchFirst('resolve_citation', variants, ctx, signal));
  const links = citationLinks(data);
  return links ? { type: 'citation', data, links } : { type: 'citation', data };
}

export async function resolve(address, { signal }, ctx) {
  const match = /^(law|article|citation)=(.+)$/.exec(address);
  if (!match) fail('未知地址', 'OBJECT_INVALID_REF');
  const [, type, raw] = match;
  if (type === 'law') return resolveLaw(raw, ctx, signal);
  if (type === 'article') return resolveArticle(raw, ctx, signal);
  return resolveCitation(raw, ctx, signal);
}

function extractItems(data) {
  if (Array.isArray(data)) return data;
  for (const key of ['results', 'laws', 'items', 'data']) {
    if (Array.isArray(data?.[key])) return data[key];
  }
  return [];
}

const oneLine = value => String(value).replace(/\s+/g, ' ').trim();

function toSearchResult(item) {
  if (!item || typeof item !== 'object') return null;
  const id = [item.id, item.law_id, item.slug].find(value => typeof value === 'string' && LAW_ID_RE.test(value));
  if (!id) return null;
  const title = oneLine(item.title ?? item.name ?? item.judul ?? '') || `法规 ${id}`;
  const label = [item.type, item.number, item.year].filter(value => value !== undefined && value !== null).join(' ');
  const detail = oneLine(item.status ?? item.abstract ?? item.snippet ?? item.summary ?? '');
  return {
    ref: refOf('law', id),
    text: oneLine([title, label, detail].filter(Boolean).join(' · '))
  };
}

async function runSearch(query, options, ctx) {
  const started = Date.now();
  try {
    const q = String(query ?? '').trim();
    if (!q) return { ok: false, latencyMs: 0, error: { kind: 'api', message: '查询不能为空' } };
    const limit = Math.min(Math.max(Number(options?.recallLimit) || 10, 1), 25);
    const data = await fetchFirst('search_laws', [{ query: q, limit }, { q, limit }], ctx, options?.signal);
    const results = extractItems(data).map(toSearchResult).filter(Boolean).slice(0, limit);
    return { ok: true, latencyMs: Date.now() - started, results };
  } catch (error) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      error: { kind: 'api', message: error?.message || '搜索失败' }
    };
  }
}

export const engine = {
  id: 'gateway.search:pasal-id-indonesian-law-a81d94a5',
  group: 'gateway.search',
  name: 'pasal_id',
  displayName: 'Pasal.id 印尼法规搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['UU 13/2003 ketenagakerjaan', 'perlindungan data pribadi', 'hak cipta']
    }
  ],
  runtime: {
    kind: 'search',
    search(query, options, ctx) {
      return runSearch(query, options, ctx);
    }
  }
};
