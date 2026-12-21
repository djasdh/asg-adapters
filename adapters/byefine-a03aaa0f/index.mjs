const ADAPTER = 'byefine-a03aaa0f';
const AUTH_RE = /auth|api[\s_-]*key|sign[\s-]*in|unauthori[sz]ed|forbidden|\b401\b|\b403\b/i;
const NOT_FOUND_RE = /not[\s_-]*found|no such|unknown|does not exist|\b404\b/i;
const ITEM_KEYS = ['results', 'guides', 'items', 'hits'];

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function isRecord(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function isTextEnvelope(value) {
  return isRecord(value) && Object.keys(value).length === 1 && typeof value.text === 'string';
}

function textPart(item) {
  if (!isRecord(item)) return '';
  if (item.type !== 'text') return '';
  return typeof item.text === 'string' ? item.text.trim() : '';
}

function contentText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  return content.map(textPart).filter(Boolean).join('\n').trim();
}

function errorText(result) {
  const text = contentText(result).replace(/\s+/g, ' ');
  if (text) return text;
  return typeof result?.message === 'string' ? result.message : '';
}

function payload(result) {
  const structured = result?.structuredContent;
  if (structured !== undefined && structured !== null) return structured;
  const text = contentText(result);
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

function unwrap(raw, key) {
  if (isRecord(raw) && isRecord(raw[key])) return raw[key];
  return raw;
}

function upstreamError(result, notFoundMessage) {
  const message = errorText(result) || '上游调用失败';
  if (AUTH_RE.test(message)) return fail('需要 ByeFine API 密钥或账户登录后才能读取', 'OBJECT_AUTH_REQUIRED');
  if (NOT_FOUND_RE.test(message)) return fail(notFoundMessage, 'OBJECT_NOT_FOUND');
  return fail(message);
}

function decodePart(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    throw fail('地址编码无效', 'OBJECT_INVALID_REF');
  }
}

function isGuideSlug(value) {
  return /^[A-Za-z0-9][A-Za-z0-9._~-]{0,127}$/.test(value);
}

function isTicketId(value) {
  return /^[A-Za-z0-9][A-Za-z0-9._~:-]{0,127}$/.test(value);
}

function guideData(raw, slug) {
  const guide = unwrap(raw, 'guide');
  if (typeof guide === 'string') return { slug, content: guide };
  if (!isRecord(guide)) throw fail('上游指南响应格式无法识别');
  if (isTextEnvelope(guide)) return { slug, content: guide.text };
  const data = { ...guide };
  if (typeof data.slug !== 'string' || !data.slug) data.slug = slug;
  return data;
}

function ticketData(raw, id) {
  const item = unwrap(raw, 'case');
  if (!isRecord(item)) throw fail('上游案件响应格式无法识别');
  const data = { ...item };
  if (data.case_id === undefined && data.id === undefined) data.case_id = id;
  return data;
}

function extractItems(raw) {
  if (Array.isArray(raw)) return raw;
  if (!isRecord(raw)) return null;
  for (const key of ITEM_KEYS) {
    if (Array.isArray(raw[key])) return raw[key];
  }
  if (isRecord(raw.data)) return extractItems(raw.data);
  return null;
}

function recordOf(item) {
  if (isRecord(item) && isRecord(item.guide)) return item.guide;
  return item;
}

function firstString(...values) {
  for (const value of values) {
    if (typeof value === 'string') {
      const text = value.replace(/\s+/g, ' ').trim();
      if (text) return text;
    }
  }
  return '';
}

function cleanText(value, max = 600) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  return text.length > max ? text.slice(0, max - 1) + '…' : text;
}

function guideSlug(item) {
  const record = recordOf(item);
  if (!isRecord(record)) return null;
  const direct = firstString(record.slug, record.guide_slug);
  if (direct && isGuideSlug(direct)) return direct;
  const url = firstString(record.url, record.path);
  if (!url) return null;
  const match = /\/guides\/([^/?#]+)/.exec(url);
  if (!match) return null;
  const slug = decodePart(match[1]);
  return isGuideSlug(slug) ? slug : null;
}

function toGuideSummary(item) {
  const record = recordOf(item);
  const slug = guideSlug(record);
  if (!slug) return null;
  const summary = firstString(record.summary, record.description, record.excerpt);
  const url = firstString(record.url);
  const out = {
    slug,
    title: firstString(record.title, record.name, record.heading) || slug
  };
  if (summary) out.summary = cleanText(summary, 300);
  if (url) out.url = url;
  return out;
}

function toResult(item) {
  const record = recordOf(item);
  const slug = guideSlug(record);
  if (!slug) return null;
  const title = firstString(record.title, record.name, record.heading);
  const summary = firstString(record.summary, record.description, record.excerpt, record.snippet);
  const text = cleanText([title, summary].filter(Boolean).join(' — '), 600);
  return {
    ref: `${ADAPTER}@file=${encodeURIComponent(slug)}`,
    text: text || slug
  };
}

async function resolveGuide(slug, ctx) {
  if (!isGuideSlug(slug)) throw fail('指南标识不合法', 'OBJECT_INVALID_REF');
  const result = await ctx.mcp.call('get_guide', { slug });
  if (result?.isError) throw upstreamError(result, '指南不存在');
  return { type: 'file', data: guideData(payload(result), slug) };
}

async function resolveGuideIndex(ctx) {
  const result = await ctx.mcp.call('list_guides', {});
  if (result?.isError) throw upstreamError(result, '指南目录不可用');
  const items = extractItems(payload(result));
  if (!items) throw fail('上游指南目录响应格式无法识别');
  return {
    type: 'file',
    data: {
      slug: 'guides',
      title: 'ByeFine 停车指南',
      guides: items.map(toGuideSummary).filter(Boolean)
    }
  };
}

async function resolveTicket(id, ctx) {
  if (!isTicketId(id)) throw fail('案件标识不合法', 'OBJECT_INVALID_REF');
  const result = await ctx.mcp.call('get_case', { case_id: id });
  if (result?.isError) throw upstreamError(result, '案件不存在或当前账户无权访问');
  return { type: 'ticket', data: ticketData(payload(result), id) };
}

export async function resolve(address, { signal, version }, ctx) {
  const file = /^file=(.+)$/.exec(address);
  if (file) {
    const slug = decodePart(file[1]);
    if (slug === 'guides') return resolveGuideIndex(ctx);
    return resolveGuide(slug, ctx);
  }
  const ticket = /^ticket=(.+)$/.exec(address);
  if (ticket) return resolveTicket(decodePart(ticket[1]), ctx);
  throw fail('未知地址', 'OBJECT_INVALID_REF');
}

function searchError(started, kind, message) {
  return {
    ok: false,
    latencyMs: Date.now() - started,
    error: { kind, message }
  };
}

function normalizeQuery(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function normalizeLimit(value) {
  const n = Number.isFinite(value) ? Math.floor(value) : 5;
  return Math.max(1, Math.min(n, 20));
}

function messageOf(error) {
  return error instanceof Error ? error.message : '搜索异常';
}

async function runSearch(query, options, ctx) {
  const started = Date.now();
  try {
    const q = normalizeQuery(query);
    if (!q) return searchError(started, 'validation', '查询不能为空');
    const result = await ctx.mcp.call('search_guides', { query: q });
    if (result?.isError) return searchError(started, 'api', errorText(result) || '搜索失败');
    const items = extractItems(payload(result));
    if (items === null) return searchError(started, 'api', '上游未返回可定位的指南列表');
    const limit = normalizeLimit(options?.recallLimit);
    return {
      ok: true,
      latencyMs: Date.now() - started,
      results: items.map(toResult).filter(Boolean).slice(0, limit)
    };
  } catch (error) {
    return searchError(started, 'api', messageOf(error));
  }
}

export const engine = {
  id: 'gateway.search:byefine-a03aaa0f',
  group: 'gateway.search',
  name: 'byefine-a03aaa0f',
  displayName: 'ByeFine 停车指南',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['如何申诉英国停车罚单', '私人停车收费通知的申诉期限', '议会 PCN 违停代码']
    }
  ],
  runtime: {
    kind: 'search',
    search: runSearch
  }
};
