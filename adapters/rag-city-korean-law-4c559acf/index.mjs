const ADAPTER_ID = 'rag-city-korean-law-4c559acf';
const SEARCH_TOOL = 'search_korean_law';
const ARTICLE_TOOL = 'get_korean_law_article';
const ITEM_KEYS = ['results', 'laws', 'items', 'matches', 'hits', 'data', 'result'];

function codedError(message, code) {
  return Object.assign(new Error(message), { code });
}

function invalidRef() {
  return codedError('地址格式无效', 'OBJECT_INVALID_REF');
}

function classifyUpstream(message) {
  const text = String(message || '上游读取失败').trim() || '上游读取失败';
  const lower = text.toLowerCase();
  if (/401|403|unauthori[sz]ed|forbidden|api[_ -]?key|auth required/.test(lower)) {
    return codedError(text, 'OBJECT_AUTH_REQUIRED');
  }
  if (/not found|no such|no .*found|404|없는|없습니다|찾을 수 없/.test(lower)) {
    return codedError(text, 'OBJECT_NOT_FOUND');
  }
  return codedError(text, 'OBJECT_UPSTREAM_ERROR');
}

function contentText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  return content
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
}

function looksLikeMissing(value) {
  const text = String(value || '').trim();
  if (!text || text.length > 300) return false;
  return /not found|no such|not exist|does not exist|no .*found|없는 조문|찾을 수 없|존재하지 않/i.test(text);
}

function parseJsonText(raw) {
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(raw);
  const candidate = fenced ? fenced[1].trim() : raw;
  try {
    return JSON.parse(candidate);
  } catch {
    if (looksLikeMissing(raw)) throw classifyUpstream(raw);
    return { text: raw };
  }
}

function parseResult(result) {
  if (result?.structuredContent != null) return result.structuredContent;
  const raw = contentText(result);
  if (!raw) throw codedError('上游未返回内容', 'OBJECT_UPSTREAM_ERROR');
  return parseJsonText(raw);
}

function isErrorPayload(payload) {
  if (!payload || Array.isArray(payload) || typeof payload !== 'object') return false;
  return typeof payload.error === 'string' && payload.error.trim().length > 0;
}

function assertNoPayloadError(payload) {
  if (isErrorPayload(payload)) throw classifyUpstream(payload.error);
}

async function callTool(ctx, tool, args) {
  const result = await ctx.mcp.call(tool, args);
  if (result?.isError) throw classifyUpstream(contentText(result) || '上游读取失败');
  const payload = parseResult(result);
  assertNoPayloadError(payload);
  return payload;
}

function isSchemaMismatch(error) {
  if (!error) return false;
  if (error.code === 'OBJECT_NOT_FOUND' || error.code === 'OBJECT_AUTH_REQUIRED') return false;
  return /invalid|required|missing|unexpected|argument|schema|validation|field|property|parameter|input|bad request/i.test(String(error.message || ''));
}

async function callWithFallback(ctx, tool, variants) {
  let lastError;
  for (let index = 0; index < variants.length; index += 1) {
    try {
      return await callTool(ctx, tool, variants[index]);
    } catch (error) {
      lastError = error;
      if (!isSchemaMismatch(error) || index === variants.length - 1) throw error;
    }
  }
  throw lastError;
}

function findArray(value, depth) {
  if (Array.isArray(value)) return value;
  if (!value || typeof value !== 'object' || depth > 1) return null;
  for (const key of ITEM_KEYS) {
    const found = findArray(value[key], depth + 1);
    if (found) return found;
  }
  return null;
}

function extractItems(payload) {
  const found = findArray(payload, 0);
  if (found) return found;
  if (payload && typeof payload === 'object' && !Array.isArray(payload) && lawNameOf(payload)) return [payload];
  return null;
}

function lawNameOf(item) {
  if (typeof item === 'string') return item.trim() || null;
  if (!item || typeof item !== 'object') return null;
  for (const key of ['law_name', 'name', 'lawName', 'title', '법령명']) {
    const value = item[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return null;
}

function normalizeName(value) {
  return String(value || '').replace(/\s+/g, '').toLowerCase();
}

function isTextValue(value) {
  if (typeof value === 'string') return value.trim().length > 0;
  if (typeof value === 'number') return Number.isFinite(value);
  return false;
}

function pickText(item, keys) {
  if (!item || typeof item !== 'object') return '';
  for (const key of keys) {
    const value = item[key];
    if (isTextValue(value)) return String(value).trim();
  }
  return '';
}

function singleLine(value, max) {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function resultTextForLaw(item, name) {
  const parts = [name];
  const kind = pickText(item, ['law_type', 'type', 'kind', 'category']);
  const effective = pickText(item, ['effective_date', 'enforcement_date', '시행일자', '시행일']);
  const summary = pickText(item, ['snippet', 'summary', 'description', 'abstract']);
  if (kind) parts.push(kind);
  if (effective) parts.push(`시행 ${effective}`);
  if (summary) parts.push(singleLine(summary, 140));
  return singleLine(parts.join(' · '), 300);
}

function lawData(item, name) {
  return typeof item === 'string' ? { name } : item;
}

function decodePart(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function recallLimit(options) {
  const n = Number(options?.recallLimit);
  if (!Number.isFinite(n) || n <= 0) return 10;
  return Math.min(Math.floor(n), 50);
}

function cleanQuery(query) {
  if (typeof query !== 'string') return '';
  return query.trim();
}

function lawResults(items, limit) {
  const results = [];
  for (const item of items) {
    const name = lawNameOf(item);
    if (!name) continue;
    results.push({
      ref: `${ADAPTER_ID}@law=${encodeURIComponent(name)}`,
      text: resultTextForLaw(item, name),
    });
    if (results.length >= limit) break;
  }
  return results;
}

function searchFailure(started, error) {
  const message = String(error?.message || '检索失败');
  const code = error?.code;
  let kind = 'api';
  if (code === 'OBJECT_AUTH_REQUIRED') kind = 'auth';
  else if (/timeout|timed out|abort/i.test(message)) kind = 'timeout';
  return { ok: false, latencyMs: Date.now() - started, error: { kind, message } };
}

function normalizeArticle(raw) {
  const compact = String(raw || '').replace(/\s+/g, '');
  let match = /^제?(\d+)조?(?:의(\d+))?$/.exec(compact);
  if (match) return `제${Number(match[1])}조${match[2] ? `의${Number(match[2])}` : ''}`;
  match = /^제?(\d+)-(\d+)$/.exec(compact);
  if (match) return `제${Number(match[1])}조의${Number(match[2])}`;
  return null;
}

function parseArticleRef(encoded) {
  const split = encoded.lastIndexOf('/');
  if (split <= 0 || split === encoded.length - 1) return null;
  const lawName = decodePart(encoded.slice(0, split)).trim();
  const articleNumber = normalizeArticle(decodePart(encoded.slice(split + 1)));
  if (!lawName || !articleNumber) return null;
  return { lawName, articleNumber };
}

function isPlainNonEmptyObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  return Object.keys(value).length > 0;
}

function normalizeArticlePayload(payload) {
  const data = Array.isArray(payload) ? payload[0] : payload;
  if (typeof data === 'string') {
    if (!data.trim()) throw codedError('上游未返回有效条文', 'OBJECT_UPSTREAM_ERROR');
    return { text: data.trim() };
  }
  if (!isPlainNonEmptyObject(data)) throw codedError('上游未返回有效条文', 'OBJECT_UPSTREAM_ERROR');
  return data;
}

async function resolveLaw(encoded, ctx) {
  const name = decodePart(encoded).trim();
  if (!name) throw invalidRef();
  const payload = await callWithFallback(ctx, SEARCH_TOOL, [{ query: name }, { keyword: name }]);
  const items = extractItems(payload);
  if (items === null) throw codedError('上游搜索结果格式无法识别', 'OBJECT_UPSTREAM_ERROR');
  const wanted = normalizeName(name);
  const match = items.find((item) => normalizeName(lawNameOf(item)) === wanted);
  if (!match) throw codedError(`未找到法令：${name}`, 'OBJECT_NOT_FOUND');
  return { type: 'law', data: lawData(match, name) };
}

async function resolveArticle(encoded, ctx) {
  const target = parseArticleRef(encoded);
  if (!target) throw invalidRef();
  const payload = await callWithFallback(ctx, ARTICLE_TOOL, [
    { law_name: target.lawName, article_number: target.articleNumber },
    { law_name: target.lawName, article: target.articleNumber },
  ]);
  return { type: 'article', data: normalizeArticlePayload(payload) };
}

export async function resolve(address, { signal, version }, ctx) {
  if (typeof address !== 'string') throw invalidRef();
  if (address.startsWith('law=')) return resolveLaw(address.slice(4), ctx);
  if (address.startsWith('article=')) return resolveArticle(address.slice(7), ctx);
  throw invalidRef();
}

export const engine = {
  id: 'gateway.search:rag-city-korean-law-4c559acf',
  group: 'gateway.search',
  name: 'rag-city-korean-law-4c559acf',
  displayName: '韩国法令检索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['민법', '근로기준법', '주택임대차보호법'],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const q = cleanQuery(query);
        if (!q) return { ok: false, latencyMs: 0, error: { kind: 'api', message: '查询不能为空' } };
        const payload = await callWithFallback(ctx, SEARCH_TOOL, [{ query: q }, { keyword: q }]);
        const items = extractItems(payload);
        if (items === null) throw codedError('上游搜索结果格式无法识别', 'OBJECT_UPSTREAM_ERROR');
        return {
          ok: true,
          latencyMs: Date.now() - started,
          results: lawResults(items, recallLimit(options)),
        };
      } catch (error) {
        return searchFailure(started, error);
      }
    },
  },
};
