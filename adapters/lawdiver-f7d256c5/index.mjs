const ADAPTER_ID = 'lawdiver-f7d256c5';
const AUTH_PATTERN = /(unauthor|authentic|api[\s_-]*key|oauth|forbidden|401|403)/i;
const NOT_FOUND_PATTERN = /(not found|no (?:case|statute|result)|404|unknown citation)/i;
const CASE_CITATION_KEYS = ['citation', 'cite', 'reporter_citation', 'citation_string', 'bluebook_citation'];
const CASE_TITLE_KEYS = ['title', 'case_name', 'name', 'short_name'];
const CASE_META_KEYS = ['court', 'jurisdiction', 'year', 'date', 'decided_at', 'snippet', 'summary', 'text', 'excerpt'];

function failure(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function invalidRef() {
  return failure('未知或无效的 LawDiver 地址', 'OBJECT_INVALID_REF');
}

function parseAddress(address, key) {
  const prefix = `${key}=`;
  if (typeof address !== 'string' || !address.startsWith(prefix)) throw invalidRef();
  let value;
  try {
    value = decodeURIComponent(address.slice(prefix.length)).trim();
  } catch (_error) {
    throw invalidRef();
  }
  if (!value) throw invalidRef();
  return value;
}

function refFor(key, value) {
  return `${ADAPTER_ID}@${key}=${encodeURIComponent(value)}`;
}

function resultText(result) {
  if (!result || !Array.isArray(result.content)) return '';
  return result.content
    .filter(part => part && part.type === 'text' && typeof part.text === 'string')
    .map(part => part.text)
    .join('\n')
    .trim();
}

function parsePayload(result) {
  if (result && result.structuredContent != null) return result.structuredContent;
  const text = resultText(result);
  if (!text) throw failure('LawDiver 未返回数据');
  try {
    return JSON.parse(text);
  } catch (_error) {
    return { text };
  }
}

function throwIfError(result) {
  if (!result || !result.isError) return;
  const text = resultText(result);
  if (AUTH_PATTERN.test(text)) throw failure('LawDiver 需要授权，请配置 LAWDIVER_API_KEY', 'OBJECT_AUTH_REQUIRED');
  if (NOT_FOUND_PATTERN.test(text)) throw failure('LawDiver 未找到该法律引证', 'OBJECT_NOT_FOUND');
  throw failure(`LawDiver 读取失败${text ? '：' + text.slice(0, 200) : ''}`);
}

async function callTool(ctx, tool, args) {
  let result;
  try {
    result = await ctx.mcp.call(tool, args);
  } catch (error) {
    const message = error?.message || '未知错误';
    if (AUTH_PATTERN.test(message)) throw failure('LawDiver 需要授权，请配置 LAWDIVER_API_KEY', 'OBJECT_AUTH_REQUIRED');
    throw failure(`LawDiver 调用失败：${message}`);
  }
  throwIfError(result);
  return parsePayload(result);
}

function asObject(data) {
  if (data && typeof data === 'object' && !Array.isArray(data)) return data;
  if (typeof data === 'string' && data.trim()) return { text: data };
  if (Array.isArray(data)) return { items: data };
  throw failure('LawDiver 返回了无法识别的数据');
}

async function resolveCitation(address, ctx) {
  const citation = parseAddress(address, 'citation');
  const data = await callTool(ctx, 'check_citation', { citation });
  return { type: 'citation', data: asObject(data) };
}

async function resolveLaw(address, ctx) {
  const citation = parseAddress(address, 'law');
  const data = await callTool(ctx, 'retrieve_case', { citation });
  return { type: 'law', data: asObject(data) };
}

async function resolveRegulation(address, ctx) {
  const citation = parseAddress(address, 'regulation');
  const data = await callTool(ctx, 'retrieve_statute', { citation });
  return { type: 'regulation', data: asObject(data) };
}

export async function resolve(address, _options, ctx) {
  if (typeof address !== 'string') throw invalidRef();
  if (address.startsWith('citation=')) return resolveCitation(address, ctx);
  if (address.startsWith('law=')) return resolveLaw(address, ctx);
  if (address.startsWith('regulation=')) return resolveRegulation(address, ctx);
  throw invalidRef();
}

function extractItems(data) {
  if (Array.isArray(data)) return data;
  if (!data || typeof data !== 'object') return [];
  for (const key of ['results', 'cases', 'items', 'data']) {
    const value = data[key];
    if (Array.isArray(value)) return value;
  }
  return [];
}

function stringValue(value) {
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number') return String(value);
  return '';
}

function firstString(object, keys) {
  for (const key of keys) {
    const value = stringValue(object[key]);
    if (value) return value;
  }
  return '';
}

function toSearchResult(item) {
  if (!item || typeof item !== 'object') return null;
  const citation = firstString(item, CASE_CITATION_KEYS);
  if (!citation) return null;
  const title = firstString(item, CASE_TITLE_KEYS) || citation;
  const meta = CASE_META_KEYS.map(key => stringValue(item[key])).filter(Boolean).join(' | ');
  const raw = meta ? `${title} | ${citation} | ${meta}` : `${title} | ${citation}`;
  const text = raw.replace(/\s+/g, ' ').trim().slice(0, 1000);
  return { ref: refFor('law', citation), text };
}

function collectResults(data, recallLimit) {
  const results = extractItems(data).map(toSearchResult).filter(Boolean);
  const limit = Number.isInteger(recallLimit) && recallLimit > 0 ? recallLimit : 10;
  return results.slice(0, limit);
}

export const engine = {
  id: 'gateway.search:lawdiver-f7d256c5',
  group: 'gateway.search',
  name: 'lawdiver',
  displayName: 'LawDiver 判例检索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['Chevron deference', 'qualified immunity excessive force']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      if (typeof query !== 'string' || !query.trim()) {
        return { ok: false, latencyMs: 0, error: { kind: 'api', message: '查询不能为空' } };
      }
      try {
        const data = await callTool(ctx, 'search_cases', { query: query.trim() });
        const results = collectResults(data, options?.recallLimit);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: error?.message || 'LawDiver 检索失败' }
        };
      }
    }
  }
};
