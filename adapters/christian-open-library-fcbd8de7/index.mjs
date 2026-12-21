const ADAPTER_ID = 'christian-open-library-fcbd8de7';
const ENGINE_ID = 'gateway.search:christian-open-library-fcbd8de7';
const SOURCE = 'christian_open_library_search_library';
const AUTH_MSG = '需要登录授权 Christian Open Library，请提供有效的访问令牌后重试';
const AUTH_RE = /\b(?:oauth|auth|authentication|authorization|unauthorized|unauthorised|forbidden|token|sign[\s_-]?in|log[\s_-]?in|login|401|403)\b|登录|授权|令牌/i;
const NO_MATCH_RE = /^(?:NOT FOUND|NO CLOSE MATCH)\b/i;
const ADDRESS_RE = /^passage=(.+)~([1-9]\d*)$/;
const LIST_KEYS = [
  'results', 'passages', 'hits', 'items', 'matches', 'records',
  'quotes', 'citations', 'sources', 'works'
];
const TITLE_KEYS = ['title', 'work', 'work_title', 'book', 'source_title', 'name'];
const AUTHOR_KEYS = ['author', 'authors', 'writer'];
const LOCATION_KEYS = ['reference', 'citation', 'ref', 'page', 'printed_page', 'year', 'location'];
const BODY_KEYS = ['quote', 'text', 'content', 'passage', 'snippet', 'excerpt', 'matched_text', 'body'];

function coded(message, code) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function normalizeQuery(value) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

function encodeQuery(query) {
  return encodeURIComponent(normalizeQuery(query)).replace(/~/g, '%7E');
}

function decodeQuery(token) {
  let query;
  try {
    query = normalizeQuery(decodeURIComponent(token));
  } catch {
    throw coded('段落地址中的检索词编码无效', 'OBJECT_INVALID_REF');
  }
  if (!query) throw coded('段落地址缺少检索词', 'OBJECT_INVALID_REF');
  return query;
}

function refFor(query, position) {
  return `${ADAPTER_ID}@passage=${encodeQuery(query)}~${position}`;
}

function oneLine(value) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  return text.length > 4000 ? `${text.slice(0, 3999)}…` : text;
}

function responseText(response) {
  if (!response || !Array.isArray(response.content)) return '';
  return response.content
    .filter((block) => block && block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('\n');
}

function parsePayload(response) {
  if (response && response.structuredContent != null) return response.structuredContent;
  const text = responseText(response);
  if (!text.trim()) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function stringHits(text) {
  const value = text.trim();
  if (!value || NO_MATCH_RE.test(value)) return [];
  return [{ text: value }];
}

function scalarHits(value) {
  return value == null ? [] : [{ text: String(value) }];
}

function findList(object) {
  for (const key of LIST_KEYS) {
    if (Array.isArray(object[key])) return object[key];
  }
  return null;
}

function nestedList(object) {
  const data = object.data;
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  return findList(data);
}

function extractHits(payload) {
  if (Array.isArray(payload)) return payload;
  if (typeof payload === 'string') return stringHits(payload);
  if (payload == null || typeof payload !== 'object') return scalarHits(payload);
  return findList(payload) || nestedList(payload) || [payload];
}

function pickText(object, keys) {
  for (const key of keys) {
    const value = object[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

function hitText(hit) {
  if (hit == null) return '';
  if (typeof hit === 'string') return oneLine(hit);
  if (typeof hit !== 'object') return oneLine(String(hit));
  const meta = [
    pickText(hit, TITLE_KEYS),
    pickText(hit, AUTHOR_KEYS),
    pickText(hit, LOCATION_KEYS)
  ].filter(Boolean).join(' · ');
  const body = pickText(hit, BODY_KEYS);
  if (body) return oneLine(meta ? `${meta}：${body}` : body);
  return oneLine(JSON.stringify(hit));
}

function mapUpstreamError(error) {
  if (error && error.code === 'OBJECT_AUTH_REQUIRED') return error;
  const raw = typeof error === 'string'
    ? error
    : `${error?.code || ''} ${error?.message || ''}`;
  if (AUTH_RE.test(raw)) return coded(AUTH_MSG, 'OBJECT_AUTH_REQUIRED');
  const detail = typeof error === 'string' ? error : error?.message;
  return coded(`Christian Open Library 调用失败：${oneLine(detail || '未知错误')}`, 'UPSTREAM_ERROR');
}

function toolError(response) {
  const detail = oneLine(responseText(response)) || '未提供错误详情';
  if (AUTH_RE.test(detail)) return coded(AUTH_MSG, 'OBJECT_AUTH_REQUIRED');
  return coded(`Christian Open Library 检索失败：${detail.slice(0, 500)}`, 'UPSTREAM_ERROR');
}

async function searchHits(query, ctx) {
  const q = normalizeQuery(query);
  if (!q) throw coded('检索词不能为空', 'OBJECT_INVALID_REF');
  let response;
  try {
    response = await ctx.mcp.call(SOURCE, { query: q });
  } catch (error) {
    throw mapUpstreamError(error);
  }
  if (response && response.isError) throw toolError(response);
  return extractHits(parsePayload(response));
}

function resultLimit(options) {
  const wanted = Number(options?.recallLimit);
  if (!Number.isFinite(wanted) || wanted < 1) return 8;
  return Math.min(Math.floor(wanted), 20);
}

function searchFailure(startedAt, message) {
  return {
    ok: false,
    latencyMs: Date.now() - startedAt,
    error: { kind: 'api', message }
  };
}

function searchErrorMessage(error) {
  if (error && error.code === 'OBJECT_AUTH_REQUIRED') return AUTH_MSG;
  return error && error.message ? error.message : '上游检索失败';
}

export async function resolve(address, _options, ctx) {
  const match = ADDRESS_RE.exec(String(address));
  if (!match) {
    throw coded('无效的段落地址，应为 passage=<url编码的检索词>~<从1开始的名次>', 'OBJECT_INVALID_REF');
  }
  const query = decodeQuery(match[1]);
  const position = Number(match[2]);
  const hits = await searchHits(query, ctx);
  if (position > hits.length) {
    throw coded('未找到该检索词下对应名次的段落', 'OBJECT_NOT_FOUND');
  }
  const passage = hits[position - 1];
  return {
    type: 'passage',
    data: {
      query,
      position,
      text: hitText(passage),
      passage
    }
  };
}

export const engine = {
  id: ENGINE_ID,
  group: 'gateway.search',
  name: 'christian_open_library',
  displayName: 'Christian Open Library',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: [
        'true holiness Ryle',
        'Chesterton Christianity has not been tried and found wanting',
        'justification by faith Puritan'
      ]
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const startedAt = Date.now();
      const q = normalizeQuery(query);
      if (!q) return searchFailure(startedAt, '查询词不能为空');
      try {
        const hits = await searchHits(q, ctx);
        const results = hits
          .slice(0, resultLimit(options))
          .map((hit, index) => ({
            ref: refFor(q, index + 1),
            text: hitText(hit)
          }))
          .filter((result) => result.text);
        return { ok: true, latencyMs: Date.now() - startedAt, results };
      } catch (error) {
        return searchFailure(startedAt, searchErrorMessage(error));
      }
    }
  }
};
