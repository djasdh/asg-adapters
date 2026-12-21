const ENGINE_NAME = 'jurixia-de98a3b9';
const AUTH_RE = /(missing_token|token_revoked|connection_expired|no_plan|account_inactive|unauthorized|invalid_token|subscription|oauth|401)/i;
const NOT_FOUND_RE = /(not[_ ]found|unknown law|no such|404|不存在|未找到)/i;
const ARRAY_KEYS = ['results', 'laws', 'items', 'hits', 'data', 'matches'];

function textOf(result) {
  const content = result?.content;
  if (typeof content === 'string') return content.trim();
  if (!Array.isArray(content)) return '';
  return content
    .filter((part) => part && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
}

function upstreamMessage(result) {
  const text = textOf(result);
  if (text) return text.slice(0, 500);
  if (result?.structuredContent) {
    return JSON.stringify(result.structuredContent).slice(0, 500);
  }
  return '上游调用失败';
}

function errorFor(message) {
  let code = 'OBJECT_UPSTREAM_ERROR';
  if (AUTH_RE.test(message)) code = 'OBJECT_AUTH_REQUIRED';
  else if (NOT_FOUND_RE.test(message)) code = 'OBJECT_NOT_FOUND';
  const error = new Error(message);
  error.code = code;
  return error;
}

function payloadOf(result) {
  if (result?.isError) throw errorFor(upstreamMessage(result));
  const structured = result?.structuredContent;
  if (structured !== undefined && structured !== null) return structured;
  const text = textOf(result);
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

function findArray(payload, depth = 0) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object' || depth > 2) return [];
  for (const key of ARRAY_KEYS) {
    const value = payload[key];
    if (Array.isArray(value)) return value;
    if (value && typeof value === 'object') {
      const nested = findArray(value, depth + 1);
      if (nested.length) return nested;
    }
  }
  return [];
}

function oneLine(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/g, ' ').trim();
}

function pickText(item, keys) {
  if (!item || typeof item !== 'object') return '';
  for (const key of keys) {
    const value = item[key];
    if (typeof value === 'string' && value.trim()) return value;
  }
  return '';
}

function sfsFrom(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const match = /(?:^|[^\d])(\d{4}:\d+)(?!\d)/.exec(String(value));
  return match ? match[1] : null;
}

function sfsOf(item) {
  if (!item || typeof item !== 'object') return null;
  const keys = ['sfs', 'sfs_number', 'sfsNumber', 'identifier', 'id', 'citation', 'title', 'name'];
  for (const key of keys) {
    const sfs = sfsFrom(item[key]);
    if (sfs) return sfs;
  }
  return null;
}

function hitText(item, sfs) {
  const title = oneLine(pickText(item, ['title', 'name', 'label', 'heading', 'law_name']));
  const detail = oneLine(pickText(item, ['summary', 'snippet', 'description', 'excerpt', 'text']));
  const parts = [title, detail].filter(Boolean).join(' — ');
  return oneLine(`SFS ${sfs}${parts ? ' — ' + parts : ''}`).slice(0, 500);
}

function limitOf(options) {
  const value = Number(options && options.recallLimit);
  if (!Number.isFinite(value) || value < 1) return 10;
  return Math.min(50, Math.trunc(value));
}

async function readLaw(sfs, ctx) {
  const payload = payloadOf(await ctx.mcp.call('jurixia_get_law', { sfs }));
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    const error = new Error('上游未返回法令对象');
    error.code = 'OBJECT_UPSTREAM_ERROR';
    throw error;
  }
  return { type: 'law', data: payload };
}

async function readCitation(citation, ctx) {
  const payload = payloadOf(
    await ctx.mcp.call('jurixia_validate_citations', { citations: [citation] })
  );
  if (Array.isArray(payload)) {
    return { type: 'citation', data: { citation, results: payload } };
  }
  if (payload && typeof payload === 'object') {
    return { type: 'citation', data: payload };
  }
  return { type: 'citation', data: { citation, result: payload } };
}

export async function resolve(address, _options, ctx) {
  const law = /^law=(\d{4}:\d+)$/.exec(address);
  if (law) return readLaw(law[1], ctx);
  const citation = /^citation=(.+)$/s.exec(address);
  if (citation) {
    const value = citation[1].trim();
    if (value) return readCitation(value, ctx);
  }
  const error = new Error('未知地址');
  error.code = 'OBJECT_INVALID_REF';
  throw error;
}

export const engine = {
  id: 'gateway.search:jurixia-de98a3b9',
  group: 'gateway.search',
  name: ENGINE_NAME,
  displayName: 'Jurixia 瑞典法令检索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['Sambolagen 3 §', 'lagen om anställningsskydd sakliga skäl', 'inkomstskattelagen']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const text = oneLine(query);
        if (!text) throw new Error('查询不能为空');
        const limit = limitOf(options);
        const payload = payloadOf(
          await ctx.mcp.call('jurixia_search_law', { query: text })
        );
        const results = [];
        const seen = new Set();
        for (const item of findArray(payload)) {
          const sfs = sfsOf(item);
          if (!sfs) continue;
          if (seen.has(sfs)) continue;
          seen.add(sfs);
          results.push({
            ref: `${ENGINE_NAME}@law=${sfs}`,
            text: hitText(item, sfs)
          });
          if (results.length >= limit) break;
        }
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: error?.message || '搜索失败' }
        };
      }
    }
  }
};
