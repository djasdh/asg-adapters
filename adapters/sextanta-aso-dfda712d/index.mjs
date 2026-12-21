const ADAPTER = 'sextanta-aso-dfda712d';

const RESULT_KEYS = ['results', 'apps', 'items', 'data', 'search_results'];
const ID_KEYS = ['app_id', 'appId', 'trackId', 'track_id', 'apple_id', 'id'];
const TITLE_KEYS = ['title', 'name', 'trackName', 'app_name'];
const DEVELOPER_KEYS = ['developer', 'artistName', 'sellerName', 'developer_name'];
const RATING_KEYS = ['rating', 'averageUserRating', 'average_rating', 'score'];
const COUNT_KEYS = ['rating_count', 'userRatingCount', 'ratingCount', 'ratings_count'];
const URL_KEYS = ['url', 'link', 'trackViewUrl', 'track_view_url', 'app_store_url'];

function invalid(message, code) {
  return Object.assign(new Error(message), { code });
}

function oneLine(value) {
  return String(value).replace(/\s+/g, ' ').trim();
}

function responseText(response) {
  if (!Array.isArray(response?.content)) return '';
  const parts = [];
  for (const item of response.content) {
    if (item?.type === 'text' && typeof item.text === 'string') parts.push(item.text);
  }
  return parts.join('\n').trim();
}

function upstreamError(response) {
  const text = responseText(response);
  if (/not found|no app|unknown app|invalid app id/i.test(text)) {
    return invalid('未找到对应应用', 'OBJECT_NOT_FOUND');
  }
  if (/unauthori[sz]ed|forbidden|api key|token/i.test(text)) {
    return invalid('上游需要凭据或授权', 'OBJECT_AUTH_REQUIRED');
  }
  const detail = text ? `：${text.slice(0, 200)}` : '';
  return invalid(`上游调用失败${detail}`, 'UPSTREAM_ERROR');
}

function decodePayload(response) {
  if (response.structuredContent != null) return response.structuredContent;
  const text = responseText(response);
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

async function callTool(tool, args, ctx) {
  const response = await ctx.mcp.call(tool, args);
  if (response?.isError) throw upstreamError(response);
  const payload = decodePayload(response);
  if (payload == null || payload === '') throw invalid('上游返回为空', 'UPSTREAM_INVALID');
  return payload;
}

function objectPayload(payload, label) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw invalid(`${label}响应不是对象`, 'UPSTREAM_INVALID');
  }
  return payload;
}

function pick(row, keys) {
  for (const key of keys) {
    const value = row?.[key];
    if (value !== undefined && value !== null && value !== '') return value;
  }
  return undefined;
}

function textValue(value) {
  if (typeof value === 'string') return oneLine(value);
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return '';
}

function digits(value) {
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value > 0 ? String(value) : null;
  }
  if (typeof value !== 'string') return null;
  const text = value.trim();
  return /^[1-9]\d*$/.test(text) ? text : null;
}

function idFromUrl(row) {
  for (const key of URL_KEYS) {
    const value = row?.[key];
    if (typeof value !== 'string') continue;
    const match = /\/id(\d+)(?:[/?#]|$)/.exec(value);
    if (match) return match[1];
  }
  return null;
}

function rowId(row) {
  const direct = digits(pick(row, ID_KEYS));
  if (direct) return direct;
  return idFromUrl(row);
}

function summary(row, title) {
  const parts = [title];
  const developer = textValue(pick(row, DEVELOPER_KEYS));
  if (developer && developer !== title) parts.push(`开发者：${developer}`);
  const rating = textValue(pick(row, RATING_KEYS));
  if (rating) parts.push(`评分：${rating}`);
  const count = textValue(pick(row, COUNT_KEYS));
  if (count) parts.push(`评分人数：${count}`);
  return oneLine(parts.join(' · '));
}

function toRecord(row) {
  const id = rowId(row);
  if (!id) throw invalid('搜索结果缺少应用 ID，无法生成引用', 'UPSTREAM_INVALID');
  const title = textValue(pick(row, TITLE_KEYS)) || '未命名应用';
  return { ref: `${ADAPTER}@store=${id}`, text: summary(row, title) };
}

function findRows(payload) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') return null;
  for (const key of RESULT_KEYS) {
    if (Array.isArray(payload[key])) return payload[key];
  }
  return null;
}

function recordsFrom(payload) {
  const rows = findRows(payload);
  if (!rows) throw invalid('无法识别搜索结果结构', 'UPSTREAM_INVALID');
  const records = [];
  for (const row of rows) records.push(toRecord(row));
  return records;
}

async function searchRecords(query, country, ctx) {
  const payload = await callTool('search_app_store', { query, country }, ctx);
  return recordsFrom(payload);
}

function decodePart(part) {
  try {
    return decodeURIComponent(part);
  } catch {
    throw invalid('地址编码无效', 'OBJECT_INVALID_REF');
  }
}

async function resolveSearch(address, ctx) {
  const body = address.slice('search-result='.length);
  const slash = body.indexOf('/');
  if (slash < 1) throw invalid('搜索地址应为 search-result=<国家>/<查询>', 'OBJECT_INVALID_REF');
  const country = body.slice(0, slash).toLowerCase();
  const query = decodePart(body.slice(slash + 1)).trim();
  if (!/^[a-z]{2}$/.test(country) || !query) {
    throw invalid('搜索地址缺少有效国家代码或查询词', 'OBJECT_INVALID_REF');
  }
  const items = await searchRecords(query, country, ctx);
  return { type: 'search-result', data: { country, query, items } };
}

async function resolveStore(address, ctx) {
  const match = /^[1-9]\d*$/.exec(address.slice('store='.length));
  if (!match) throw invalid('store 地址应为数字应用 ID', 'OBJECT_INVALID_REF');
  const payload = await callTool('get_app', { app_id: match[0] }, ctx);
  return { type: 'store', data: objectPayload(payload, '应用') };
}

async function resolveReview(address, ctx) {
  const parts = address.slice('review='.length).split('/');
  if (parts.length !== 3) {
    throw invalid('review 地址应为 review=<标题>/<副标题>/<关键词字段>', 'OBJECT_INVALID_REF');
  }
  const title = decodePart(parts[0]).trim();
  const subtitle = decodePart(parts[1]).trim();
  const keywords = decodePart(parts[2]).trim();
  if (!title) throw invalid('review 地址缺少标题', 'OBJECT_INVALID_REF');
  const payload = await callTool('check_metadata', { title, subtitle, keywords }, ctx);
  return { type: 'review', data: objectPayload(payload, '元数据检查') };
}

export async function resolve(address, _options, ctx) {
  if (typeof address !== 'string') throw invalid('地址必须是字符串', 'OBJECT_INVALID_REF');
  if (address.startsWith('search-result=')) return resolveSearch(address, ctx);
  if (address.startsWith('store=')) return resolveStore(address, ctx);
  if (address.startsWith('review=')) return resolveReview(address, ctx);
  throw invalid('未知地址', 'OBJECT_INVALID_REF');
}

function applyLimit(records, options) {
  const limit = Number(options?.recallLimit);
  if (Number.isInteger(limit) && limit > 0) return records.slice(0, limit);
  return records;
}

function errorMessage(error) {
  if (error instanceof Error && error.message) return error.message;
  return '搜索失败';
}

function failure(started, message) {
  return {
    ok: false,
    latencyMs: Date.now() - started,
    error: { kind: 'api', message }
  };
}

export const engine = {
  id: 'gateway.search:sextanta-aso-dfda712d',
  group: 'gateway.search',
  name: 'sextanta-aso',
  displayName: 'Sextanta ASO 应用搜索',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: ['fitness', 'photo editor', 'habit tracker']
  }],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      const text = String(query ?? '').trim();
      if (!text) return failure(started, '查询不能为空');
      try {
        if (options?.signal?.aborted) throw new Error('查询已取消');
        const records = await searchRecords(text, 'us', ctx);
        return {
          ok: true,
          latencyMs: Date.now() - started,
          results: applyLimit(records, options)
        };
      } catch (error) {
        return failure(started, errorMessage(error));
      }
    }
  }
};
