const ADAPTER_ID = 'carbonmeld-8d6c086f';
const SEARCH_TOOL = 'carbonmeld_search_projects';
const GET_TOOL = 'carbonmeld_get_project';
const AUTH_RE = /unauthori[sz]ed|authentication required|oauth|invalid token|missing token|401|403|sign.?in/i;
const NOT_FOUND_RE = /not found|no such|unknown project|404/i;

function codedError(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function textFromContent(response) {
  const content = Array.isArray(response?.content) ? response.content : [];
  const hit = content.find((item) => item && item.type === 'text' && typeof item.text === 'string');
  return hit ? hit.text : '';
}

function parsePayload(response) {
  if (response && response.structuredContent !== undefined && response.structuredContent !== null) {
    return response.structuredContent;
  }
  const text = textFromContent(response).trim();
  if (!text) throw new Error('上游未返回可解析内容');
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('上游返回内容不是有效 JSON');
  }
}

function errorFromObject(value) {
  if (!isRecord(value)) return '';
  if (typeof value.message === 'string') return value.message;
  if (typeof value.error === 'string') return value.error;
  if (isRecord(value.error) && typeof value.error.message === 'string') return value.error.message;
  return '';
}

function upstreamMessage(response) {
  return errorFromObject(response?.structuredContent).trim()
    || textFromContent(response).trim()
    || '上游工具返回错误';
}

function failureFromResponse(response) {
  const message = upstreamMessage(response);
  if (AUTH_RE.test(message)) return codedError(message, 'OBJECT_AUTH_REQUIRED');
  if (NOT_FOUND_RE.test(message)) return codedError(message, 'OBJECT_NOT_FOUND');
  return new Error(message);
}

function failureFromException(error) {
  const message = error?.message ? error.message : String(error);
  if (AUTH_RE.test(message)) return codedError(message, 'OBJECT_AUTH_REQUIRED');
  return error instanceof Error ? error : new Error(message);
}

function decodeProjectToken(address) {
  const match = /^project=(.+)$/.exec(address);
  if (!match) throw codedError('未知对象地址', 'OBJECT_INVALID_REF');
  let token;
  try {
    token = decodeURIComponent(match[1]).trim();
  } catch {
    throw codedError('项目标识编码无效', 'OBJECT_INVALID_REF');
  }
  if (!token) throw codedError('项目标识不能为空', 'OBJECT_INVALID_REF');
  return token;
}

function toProjectArgument(token) {
  const numeric = Number(token);
  return Number.isSafeInteger(numeric) && String(numeric) === token ? numeric : token;
}

function unwrapProject(payload) {
  if (isRecord(payload) && isRecord(payload.project)) return payload.project;
  return payload;
}

function extractRows(payload) {
  if (Array.isArray(payload)) return payload;
  if (!isRecord(payload)) return [];
  for (const key of ['projects', 'results', 'items', 'data']) {
    if (Array.isArray(payload[key])) return payload[key];
  }
  return [];
}

function plainText(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return '';
}

function firstText(values) {
  for (const value of values) {
    const text = plainText(value).trim();
    if (text) return text;
  }
  return '';
}

function oneLine(value) {
  return String(value).replace(/\s+/g, ' ').trim();
}

function appendDetail(parts, label, value) {
  const text = plainText(value).trim();
  if (text) parts.push(`${label}:${text}`);
}

function candidateToken(row) {
  if (!isRecord(row)) return '';
  for (const key of ['id', 'project_id', 'projectId', 'slug', 'key']) {
    const value = row[key];
    if (typeof value === 'number') return String(value);
    if (typeof value === 'string' && value.trim() !== '') return value.trim();
  }
  return '';
}

function candidateText(row, token) {
  const title = firstText([row.name, row.title, row.project_name]) || `项目 ${token}`;
  const parts = [title];
  appendDetail(parts, '登记处', row.registry);
  appendDetail(parts, '标准', row.standard);
  appendDetail(parts, '国家', row.country);
  appendDetail(parts, '行业', row.sector);
  appendDetail(parts, '评分', row.rating);
  appendDetail(parts, '状态', row.status);
  const summary = firstText([row.summary, row.description]);
  if (summary) parts.push(summary);
  return oneLine(parts.join('；')).slice(0, 600);
}

function makeCandidate(row) {
  const token = candidateToken(row);
  if (!token) return null;
  return {
    ref: `${ADAPTER_ID}@project=${encodeURIComponent(token)}`,
    text: candidateText(row, token)
  };
}

function recallLimit(value, total) {
  if (Number.isFinite(value) && value > 0) return Math.min(Math.floor(value), total);
  return Math.min(total, 20);
}

function buildResults(rows, limit) {
  const results = [];
  for (const row of rows) {
    if (results.length >= limit) break;
    const item = makeCandidate(row);
    if (item) results.push(item);
  }
  return results;
}

export async function resolve(address, options = {}, ctx) {
  const token = decodeProjectToken(address);
  if (options.signal?.aborted) throw codedError('读取已取消', 'ABORTED');

  let response;
  try {
    response = await ctx.mcp.call(GET_TOOL, { id: toProjectArgument(token) });
  } catch (error) {
    throw failureFromException(error);
  }
  if (response?.isError) throw failureFromResponse(response);

  const data = unwrapProject(parsePayload(response));
  if (!isRecord(data)) throw new Error('上游返回的项目记录格式无效');
  return { type: 'project', data };
}

export const engine = {
  id: 'gateway.search:carbonmeld-8d6c086f',
  group: 'gateway.search',
  name: 'carbonmeld-8d6c086f',
  displayName: 'CarbonMeld 项目搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['Brazil REDD+ project', 'CORSIA eligible project']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options = {}, ctx) {
      const startedAt = Date.now();
      try {
        const text = String(query ?? '').trim();
        if (!text) throw new Error('搜索词不能为空');
        if (options.signal?.aborted) throw codedError('搜索已取消', 'ABORTED');

        const response = await ctx.mcp.call(SEARCH_TOOL, { query: text });
        if (response?.isError) throw failureFromResponse(response);

        const rows = extractRows(parsePayload(response));
        const limit = recallLimit(options.recallLimit, rows.length);
        return {
          ok: true,
          latencyMs: Date.now() - startedAt,
          results: buildResults(rows, limit)
        };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - startedAt,
          error: {
            kind: 'api',
            message: error?.message ? error.message : String(error)
          }
        };
      }
    }
  }
};
