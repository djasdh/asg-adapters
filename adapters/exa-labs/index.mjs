const ADAPTER = 'exa-labs';
const PAGE = 'web-page';
const SEARCH_TOOL = 'exa_labs_search';
const FETCH_TOOL = 'exa_labs_fetch';

function invalid(message) {
  throw Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function pageUrl(address) {
  const match = /^web-page=(.+)$/.exec(String(address || ''));
  if (!match) invalid('未知网页地址');
  let decoded;
  try {
    decoded = decodeURIComponent(match[1]);
  } catch {
    invalid('网页地址编码无效');
  }
  let parsed;
  try {
    parsed = new URL(decoded);
  } catch {
    invalid('网页地址无效');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    invalid('仅支持 http(s) 网页');
  }
  return parsed.toString();
}

function refFor(url) {
  return `${ADAPTER}@${PAGE}=${encodeURIComponent(url)}`;
}

function oneLine(value, limit = 240) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, limit);
}

function textOf(result) {
  if (!Array.isArray(result?.content)) return '';
  return result.content
    .filter((part) => typeof part?.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
}

function payloadOf(result) {
  const structured = result?.structuredContent;
  if (structured && typeof structured === 'object') return structured;
  const text = textOf(result);
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

function upstreamError(result, fallback) {
  const message = textOf(result) || fallback;
  const auth = /401|403|unauthor|api[- ]?key|credential|quota/i.test(message);
  return Object.assign(new Error(fallback), {
    code: auth ? 'OBJECT_AUTH_REQUIRED' : 'OBJECT_NOT_FOUND'
  });
}

function titleFromText(text) {
  const match = /^#\s+(.+)$/m.exec(text) || /^Title:\s*(.+)$/mi.exec(text);
  return match ? match[1].trim() : '';
}

function normalizePage(hit, url) {
  const content = String(hit.text ?? hit.content ?? hit.markdown ?? hit.summary ?? '');
  if (!content.trim()) return null;
  return {
    url: hit.url || url,
    title: oneLine(hit.title || hit.url || url),
    content
  };
}

function pickPage(payload, raw, url) {
  const list = Array.isArray(payload?.results) ? payload.results : [];
  const hit = list.find((item) => item?.url === url) || list[0];
  if (hit) return normalizePage(hit, url);
  const inline = payload?.content ?? payload?.text ?? payload?.markdown;
  if (typeof inline === 'string' && inline.trim()) {
    return { url, title: oneLine(payload.title || titleFromText(inline) || url), content: inline };
  }
  const rawText = (raw ?? '').trim();
  if (rawText && !/^error\b/i.test(rawText)) {
    return { url, title: oneLine(titleFromText(rawText) || url), content: rawText };
  }
  return null;
}

function urlsFromText(text) {
  const seen = new Set();
  const blocks = String(text || '').split(/\n\s*\n|\n(?=\s*\d+[.)]\s)/);
  const found = [];
  for (const block of blocks) {
    const url = (/(https?:\/\/[^\s)\]"'<>]+)/.exec(block) || [])[1];
    const clean = url?.replace(/[.,;:]+$/, '');
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    const title = (/^Title:\s*(.+)$/mi.exec(block) || [])[1] || '';
    const snippet = oneLine(block, 180);
    found.push({ url: clean, title: title || snippet || clean, text: snippet });
  }
  return found;
}

function searchItems(payload, raw) {
  const candidate = payload?.results ?? payload?.items ?? (Array.isArray(payload) ? payload : null);
  const list = Array.isArray(candidate) ? candidate : [];
  const valid = list.filter(
    (item) => item && typeof item.url === 'string' && /^https?:\/\//i.test(item.url)
  );
  return valid.length ? valid : urlsFromText(raw);
}

function toEngineResults(items) {
  const out = [];
  const seen = new Set();
  for (const item of items) {
    const url = item.url;
    if (seen.has(url)) continue;
    seen.add(url);
    const title = oneLine(item.title || item.url, 160);
    const snippet = oneLine(item.text ?? item.summary ?? '', 240);
    out.push({ ref: refFor(url), text: snippet ? `${title} — ${snippet}` : title });
  }
  return out;
}

export async function resolve(address, _context, ctx) {
  const url = pageUrl(address);
  const result = await ctx.mcp.call(FETCH_TOOL, { urls: [url], maxCharacters: 8000 });
  if (result?.isError) throw upstreamError(result, '读取网页失败');
  const page = pickPage(payloadOf(result), textOf(result), url);
  if (!page || !String(page.content || '').trim()) {
    throw Object.assign(new Error('网页内容为空'), { code: 'OBJECT_NOT_FOUND' });
  }
  return { type: PAGE, data: page };
}

export const engine = {
  id: 'gateway.search:exa-labs',
  group: 'gateway.search',
  name: 'exa-labs',
  displayName: 'Exa 网页搜索',
  capabilities: () => [
    { category: 'general', requiresQuery: true, examples: ['Exa MCP server 文档', 'OpenAI 最新公告'] }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      const q = oneLine(query, 500);
      if (!q) {
        return { ok: false, latencyMs: 0, error: { kind: 'invalid', message: '查询词不能为空' } };
      }
      const limit = Math.min(Math.max(Number(options?.recallLimit) || 5, 1), 20);
      try {
        const result = await ctx.mcp.call(SEARCH_TOOL, { query: q, numResults: limit });
        if (result?.isError) throw new Error(textOf(result) || 'Exa 搜索失败');
        const items = searchItems(payloadOf(result), textOf(result));
        const results = toEngineResults(items).slice(0, limit);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (err) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: oneLine(err?.message || String(err), 300) }
        };
      }
    }
  }
};
