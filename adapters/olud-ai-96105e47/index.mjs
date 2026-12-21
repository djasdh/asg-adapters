const ADAPTER_ID = 'olud-ai-96105e47';
const SOURCE = {
  search: 'olud_ai_search_projects',
  project: 'olud_ai_get_project',
  models: 'olud_ai_list_models',
};
const LIST_KEYS = ['results', 'projects', 'models', 'items', 'data', 'entries', 'records', 'list', 'catalog'];
const WRAP_KEYS = ['project', 'result', 'data', 'item'];
const MODEL_PARAMS = new Set(['provider', 'max_price_out', 'min_context', 'free_only', 'rank']);
const COLLECTION_PARAMS = new Set(['provider', 'max_price_out', 'min_context', 'free_only', 'limit']);
const PRICE_KEY = /price|cost/i;

function fail(code, message) {
  throw Object.assign(new Error(message), { code });
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function oneLine(value) {
  return String(value).replace(/\s+/g, ' ').trim();
}

function firstString(item, keys) {
  for (const key of keys) {
    const text = valueText(item?.[key]);
    if (text) return text;
  }
  return '';
}

function valueText(value) {
  if (typeof value === 'string') return value.trim();
  if (isRecord(value)) return firstString(value, ['full_name', 'fullName', 'name', 'html_url', 'url']);
  return '';
}

function contentText(result) {
  if (!Array.isArray(result?.content)) return '';
  return result.content.map((part) => part?.text ?? '').join('\n').trim();
}

function parseJsonText(text) {
  const line = text.indexOf('\n');
  const body = (line >= 0 ? text.slice(line + 1) : text).trim();
  try {
    return JSON.parse(body);
  } catch {
    // 某些实现可能把摘要和 JSON 放在同一行，继续尝试从首个 JSON 起始符解析。
  }
  const start = text.search(/[\[{]/);
  if (start < 0) fail('UPSTREAM_INVALID', '上游响应中没有 JSON 数据');
  try {
    return JSON.parse(text.slice(start));
  } catch {
    fail('UPSTREAM_INVALID', '上游响应不是合法 JSON');
  }
}

function parsePayload(result) {
  if (result?.structuredContent != null) return result.structuredContent;
  return parseJsonText(contentText(result));
}

async function callUpstream(ctx, source, args) {
  const result = await ctx.mcp.call(source, args);
  if (result?.isError) {
    const detail = oneLine(contentText(result)).slice(0, 300);
    fail('UPSTREAM_ERROR', detail || '上游工具返回错误');
  }
  return parsePayload(result);
}

function arrayFrom(value, depth) {
  if (Array.isArray(value)) return value;
  if (depth <= 0 || !isRecord(value)) return null;
  for (const key of LIST_KEYS) {
    const found = arrayFrom(value[key], depth - 1);
    if (found) return found;
  }
  return Object.values(value).find(Array.isArray) ?? null;
}

function listFrom(payload) {
  return arrayFrom(payload, 2) ?? [];
}

function decodePart(raw) {
  try {
    return decodeURIComponent(raw);
  } catch {
    fail('OBJECT_INVALID_REF', '地址编码无效');
  }
}

function unwrap(payload) {
  let value = payload;
  for (let depth = 0; depth < 2; depth += 1) {
    const key = WRAP_KEYS.find((name) => isRecord(value?.[name]));
    if (!key) break;
    value = value[key];
  }
  return value;
}

function repoLocator(text) {
  const value = oneLine(text);
  if (!value) return null;
  const url = /^https?:\/\/(?:www\.)?github\.com\/([^/\s?#]+)\/([^/\s?#]+)/i.exec(value);
  if (url) return `${url[1]}/${url[2].replace(/\.git$/i, '')}`;
  if (/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(value)) return value;
  return null;
}

function projectLocator(item) {
  if (!isRecord(item)) return null;
  const slug = firstString(item, ['slug', 'project_slug', 'projectSlug']);
  if (slug) return slug;
  const repo = firstString(item, [
    'repo', 'repository', 'full_name', 'fullName', 'github',
    'repo_url', 'repoUrl', 'github_url', 'githubUrl', 'html_url', 'url',
  ]);
  return repoLocator(repo);
}

function projectRef(locator) {
  return `${ADAPTER_ID}@project=${encodeURIComponent(locator)}`;
}

function isScalar(value) {
  return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean';
}

function scalarBits(item, pattern, max) {
  const bits = [];
  for (const [key, value] of Object.entries(item)) {
    if (bits.length >= max) break;
    if (!pattern.test(key) || !isScalar(value)) continue;
    const text = oneLine(value).slice(0, 120);
    if (text) bits.push(`${key}=${text}`);
  }
  return bits;
}

function projectSummary(item, locator) {
  const label = firstString(item, ['name', 'full_name', 'repo', 'slug', 'title']) || locator;
  const bits = scalarBits(item, /star|fork|licen[cs]e|language|health|score|growth|release/i, 7);
  const description = oneLine(firstString(item, ['description', 'summary', 'tagline'])).slice(0, 160);
  return oneLine([label, ...bits, description].filter(Boolean).join(' · ')).slice(0, 600);
}

function modelLabel(item) {
  return firstString(item, ['name', 'model', 'id', 'slug', 'model_id', 'modelId', 'title']) || '未命名模型';
}

function modelSummary(item) {
  const bits = scalarBits(
    item,
    /provider|vendor|price|cost|context|modal|tool|licen[cs]e|parameter|size/i,
    10,
  );
  return oneLine([modelLabel(item), ...bits].filter(Boolean).join(' · ')).slice(0, 600);
}

function parseQuery(qs, allowed) {
  const raw = {};
  for (const [key, value] of new URLSearchParams(qs ?? '')) {
    if (!allowed.has(key) || Object.hasOwn(raw, key)) {
      fail('OBJECT_INVALID_REF', `不支持或重复的查询参数：${key}`);
    }
    raw[key] = value;
  }
  return raw;
}

function parseNonNegative(raw, key) {
  if (raw === undefined || raw === '') return undefined;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) {
    fail('OBJECT_INVALID_REF', `${key} 必须是非负数字`);
  }
  return value;
}

function numberField(raw, key, integer) {
  const value = parseNonNegative(raw, key);
  if (value === undefined) return undefined;
  if (integer && !Number.isInteger(value)) {
    fail('OBJECT_INVALID_REF', `${key} 必须是整数`);
  }
  return value;
}

function readBoolean(raw, key) {
  if (raw === undefined) return undefined;
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  fail('OBJECT_INVALID_REF', `${key} 必须是 true 或 false`);
}

function readFilters(raw) {
  const filters = {};
  const provider = (raw.provider ?? '').trim();
  if (provider) filters.provider = provider;
  const max = numberField(raw.max_price_out, 'max_price_out', false);
  if (max !== undefined) filters.max_price_out = max;
  const min = numberField(raw.min_context, 'min_context', true);
  if (min !== undefined) filters.min_context = min;
  const free = readBoolean(raw.free_only, 'free_only');
  if (free !== undefined) filters.free_only = free;
  return filters;
}

function readLimit(raw) {
  const value = numberField(raw, 'limit', true);
  if (value === undefined) return 5;
  if (value < 1 || value > 100) {
    fail('OBJECT_INVALID_REF', 'limit 必须是 1 到 100 的整数');
  }
  return value;
}

function readRank(raw) {
  if (raw === undefined || raw === '') {
    fail('OBJECT_INVALID_REF', 'rank 必须以正整数给出');
  }
  const rank = Number(raw);
  if (!Number.isInteger(rank) || rank < 1 || rank > 100) {
    fail('OBJECT_INVALID_REF', 'rank 必须是 1 到 100 的整数');
  }
  return rank;
}

function readModelLocator(qs) {
  const raw = parseQuery(qs, MODEL_PARAMS);
  return { rank: readRank(raw.rank), filters: readFilters(raw) };
}

function readCollectionQuery(qs) {
  const raw = parseQuery(qs, COLLECTION_PARAMS);
  return { limit: readLimit(raw.limit), filters: readFilters(raw) };
}

function filterPairs(filters) {
  const pairs = [];
  if (filters.provider !== undefined) pairs.push(['provider', filters.provider]);
  if (filters.max_price_out !== undefined) pairs.push(['max_price_out', String(filters.max_price_out)]);
  if (filters.min_context !== undefined) pairs.push(['min_context', String(filters.min_context)]);
  if (filters.free_only !== undefined) pairs.push(['free_only', String(filters.free_only)]);
  return pairs;
}

function modelRef(filters, rank, type = 'model') {
  const params = new URLSearchParams(filterPairs(filters));
  params.set('rank', String(rank));
  return `${ADAPTER_ID}@${type}?${params.toString()}`;
}

function modelRecord(row, filters, rank) {
  if (!isRecord(row)) return null;
  return { ref: modelRef(filters, rank), text: modelSummary(row) };
}

async function resolveCollection(qs, ctx) {
  const { filters, limit } = readCollectionQuery(qs);
  const payload = await callUpstream(ctx, SOURCE.models, { ...filters, limit });
  const items = listFrom(payload)
    .map((row, index) => modelRecord(row, filters, index + 1))
    .filter(Boolean);
  return { type: 'collection', data: { items } };
}

async function fetchModel(filters, rank, ctx) {
  const payload = await callUpstream(ctx, SOURCE.models, { ...filters, limit: rank });
  const rows = listFrom(payload);
  if (rows.length < rank) {
    fail('OBJECT_NOT_FOUND', '当前上游返回中不存在该序号，可能超出当前套餐的单次结果上限');
  }
  const item = rows[rank - 1];
  if (!isRecord(item)) fail('UPSTREAM_INVALID', '上游模型记录不是对象');
  return item;
}

async function resolveModel(qs, ctx) {
  const { filters, rank } = readModelLocator(qs);
  const item = await fetchModel(filters, rank, ctx);
  return {
    type: 'model',
    data: item,
    links: {
      price: {
        ref: modelRef(filters, rank, 'price'),
        text: '该模型的价格视图',
      },
    },
  };
}

function priceData(item) {
  const prices = {};
  for (const [key, value] of Object.entries(item)) {
    if (PRICE_KEY.test(key) && value != null) prices[key] = value;
  }
  if (Object.keys(prices).length === 0) {
    fail('OBJECT_NOT_FOUND', '该模型记录没有可识别的价格字段');
  }
  return {
    model: modelLabel(item),
    provider: firstString(item, ['provider', 'vendor', 'owned_by']) || null,
    prices,
  };
}

async function resolvePrice(qs, ctx) {
  const { filters, rank } = readModelLocator(qs);
  const item = await fetchModel(filters, rank, ctx);
  return {
    type: 'price',
    data: priceData(item),
    links: {
      model: {
        ref: modelRef(filters, rank),
        text: '完整模型记录',
      },
    },
  };
}

async function resolveProject(encoded, ctx) {
  const locator = decodePart(encoded).trim();
  if (!locator) fail('OBJECT_INVALID_REF', '项目标识不能为空');
  const payload = await callUpstream(ctx, SOURCE.project, { project: locator });
  const item = unwrap(payload);
  if (!isRecord(item)) fail('UPSTREAM_INVALID', '上游项目记录不是对象');
  return { type: 'project', data: item };
}

async function resolveQuery(kind, qs, ctx) {
  if (kind === 'model') return resolveModel(qs, ctx);
  if (kind === 'price') return resolvePrice(qs, ctx);
  return resolveCollection(qs, ctx);
}

export async function resolve(address, options, ctx) {
  const project = /^project=(.+)$/.exec(address);
  if (project) return resolveProject(project[1], ctx);
  const query = /^(model|price|collection)(?:\?(.*))?$/.exec(address);
  if (!query) fail('OBJECT_INVALID_REF', `无法解析地址：${address}`);
  return resolveQuery(query[1], query[2], ctx);
}

function searchRecord(item) {
  if (!isRecord(item)) return null;
  const locator = projectLocator(item);
  if (!locator) return null;
  return { ref: projectRef(locator), text: projectSummary(item, locator) };
}

function searchResults(payload) {
  const rows = listFrom(payload);
  const results = rows.map(searchRecord).filter(Boolean);
  if (rows.length > 0 && results.length === 0) {
    fail('UPSTREAM_INVALID', '上游项目记录缺少可用于定位的 slug、owner/repo 或 GitHub URL');
  }
  return results;
}

function clampLimit(raw) {
  const value = Number(raw);
  if (!Number.isFinite(value)) return 10;
  return Math.max(1, Math.min(100, Math.floor(value)));
}

function messageOf(error) {
  return oneLine(error?.message || '未知上游错误').slice(0, 300);
}

async function runSearch(query, options, ctx) {
  const started = Date.now();
  try {
    const text = typeof query === 'string' ? query.trim() : '';
    if (!text) fail('OBJECT_INVALID_REF', '查询词不能为空');
    const payload = await callUpstream(ctx, SOURCE.search, {
      query: text,
      limit: clampLimit(options?.recallLimit),
    });
    const results = searchResults(payload);
    return { ok: true, latencyMs: Date.now() - started, results };
  } catch (error) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      error: { kind: 'api', message: messageOf(error) },
    };
  }
}

export const engine = {
  id: `gateway.search:${ADAPTER_ID}`,
  group: 'gateway.search',
  name: ADAPTER_ID,
  displayName: 'olud.ai 开源 AI 项目搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['open-source alternatives to Notion', 'OCR', 'local LLM runner'],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      return runSearch(query, options, ctx);
    },
  },
};
