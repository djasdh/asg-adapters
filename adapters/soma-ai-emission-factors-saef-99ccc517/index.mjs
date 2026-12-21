const ADAPTER = 'soma-ai-emission-factors-saef-99ccc517';

const TOOLS = {
  footprint: 'estimate_footprint',
  modality: 'estimate_modality',
  compare: 'compare_regions',
  modelClass: 'model_class',
  regions: 'list_regions',
};

function fail(message, code = 'OBJECT_INVALID_REF') {
  const error = new Error(message);
  error.code = code;
  throw error;
}

function safeDecode(text) {
  try {
    return decodeURIComponent(text);
  } catch {
    fail('地址编码无效');
  }
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function textOf(result) {
  if (!result || !Array.isArray(result.content)) return '';
  const part = result.content.find((item) => item && item.type === 'text' && typeof item.text === 'string');
  return part ? part.text : '';
}

function parseText(text) {
  if (!text) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function readResult(result, missingCode) {
  if (!result) fail('上游未返回结果', 'UPSTREAM_ERROR');
  const text = textOf(result);
  if (result.isError) fail(text || '上游工具返回错误', missingCode || 'UPSTREAM_ERROR');
  const data = result.structuredContent ?? parseText(text);
  if (data === null || typeof data !== 'object') fail('上游返回格式无法解析', 'UPSTREAM_ERROR');
  return data;
}

async function callTool(ctx, tool, args, missingCode) {
  let result;
  try {
    result = await ctx.mcp.call(tool, args);
  } catch (error) {
    const reason = error && error.message ? error.message : String(error);
    fail(`上游调用失败：${reason}`, 'UPSTREAM_ERROR');
  }
  return readResult(result, missingCode);
}

function parseQuery(query) {
  if (!query) fail('缺少查询参数');
  return new URLSearchParams(query);
}

function assertParams(params, allowed) {
  for (const key of new Set(params.keys())) {
    if (!allowed.includes(key)) fail(`未知查询参数：${key}`);
  }
}

function singleParam(params, name, required = true) {
  const values = params.getAll(name);
  if (values.length > 1) fail(`查询参数重复：${name}`);
  const value = values[0];
  if (value === undefined) {
    if (required) fail(`缺少查询参数：${name}`);
    return undefined;
  }
  if (value.trim() === '') fail(`查询参数不能为空：${name}`);
  return value;
}

function requiredText(params, name) {
  return singleParam(params, name).trim();
}

function optionalText(params, name) {
  const value = singleParam(params, name, false);
  return value === undefined ? undefined : value.trim();
}

function parseTokens(raw) {
  if (!/^(?:0|[1-9]\d*)$/.test(raw)) fail('tokens 必须是非负整数');
  const value = Number(raw);
  if (!Number.isSafeInteger(value)) fail('tokens 超出安全整数范围');
  return value;
}

function parseNonNegativeNumber(raw, label) {
  if (!/^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(raw)) fail(`${label} 必须是非负数`);
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) fail(`${label} 必须是非负数`);
  return value;
}

function parsePositiveNumber(raw, label) {
  const value = parseNonNegativeNumber(raw, label);
  if (!(value > 0)) fail(`${label} 必须大于 0`);
  return value;
}

function requireFields(data, fields) {
  for (const field of fields) {
    if (data[field] === undefined || data[field] === null) {
      fail(`上游响应缺少字段：${field}`, 'UPSTREAM_ERROR');
    }
  }
  return data;
}

function ensureEmission(data) {
  requireFields(data, ['carbon', 'model_class', 'region_used', 'dataset_version']);
  if (!isRecord(data.carbon)) fail('上游响应字段 carbon 无效', 'UPSTREAM_ERROR');
  return data;
}

function ensureCarbon(data) {
  requireFields(data, ['regions', 'errors', 'dataset_version']);
  if (!Array.isArray(data.regions) || !Array.isArray(data.errors)) {
    fail('上游比较结果格式无效', 'UPSTREAM_ERROR');
  }
  return data;
}

function ensureModel(data) {
  requireFields(data, ['model', 'model_class', 'description', 'dataset_version']);
  return data;
}

function modelLink(model) {
  return {
    ref: `${ADAPTER}@model=${encodeURIComponent(model)}`,
    text: `SAEF 模型类别 ${model}`,
  };
}

function emissionLinks(model, data) {
  if (data && data.model_type) return {};
  return { model: modelLink(model) };
}

async function fetchFootprint(query, ctx) {
  const params = parseQuery(query);
  assertParams(params, ['model', 'tokens', 'region']);
  const model = requiredText(params, 'model');
  const tokens = parseTokens(singleParam(params, 'tokens'));
  const region = optionalText(params, 'region') ?? 'global';
  const data = await callTool(ctx, TOOLS.footprint, { tokens, model, region }, 'UPSTREAM_ERROR');
  ensureEmission(data);
  return { type: 'emission', data, links: emissionLinks(model, data) };
}

async function fetchModality(query, ctx) {
  const params = parseQuery(query);
  assertParams(params, ['model', 'unit', 'count', 'region', 'megapixels']);
  const model = requiredText(params, 'model');
  const unit = requiredText(params, 'unit');
  const count = parseNonNegativeNumber(singleParam(params, 'count'), 'count');
  const region = optionalText(params, 'region') ?? 'global';
  const megapixelsRaw = optionalText(params, 'megapixels');
  const args = { unit_count: count, unit, model, region };
  if (megapixelsRaw !== undefined) args.megapixels = parsePositiveNumber(megapixelsRaw, 'megapixels');
  const data = await callTool(ctx, TOOLS.modality, args, 'UPSTREAM_ERROR');
  ensureEmission(data);
  return { type: 'emission', data, links: emissionLinks(model, data) };
}

async function fetchCarbon(query, ctx) {
  const params = parseQuery(query);
  assertParams(params, ['model', 'tokens', 'region']);
  const model = requiredText(params, 'model');
  const tokens = parseTokens(singleParam(params, 'tokens'));
  const regions = params.getAll('region').map((item) => item.trim());
  if (regions.length === 0) fail('至少需要一个 region 参数');
  if (regions.some((item) => item === '')) fail('region 参数不能为空');
  const uniqueRegions = [...new Set(regions)];
  const data = await callTool(
    ctx,
    TOOLS.compare,
    { tokens, model, regions: uniqueRegions },
    'UPSTREAM_ERROR',
  );
  ensureCarbon(data);
  return { type: 'carbon', data };
}

async function resolveEmission(address, ctx) {
  if (address.startsWith('emission=footprint?')) {
    return fetchFootprint(address.slice('emission=footprint?'.length), ctx);
  }
  if (address.startsWith('emission=modality?')) {
    return fetchModality(address.slice('emission=modality?'.length), ctx);
  }
  fail('未知排放估算地址');
}

async function resolveCarbon(address, ctx) {
  if (!address.startsWith('carbon=compare?')) fail('未知碳排比较地址');
  return fetchCarbon(address.slice('carbon=compare?'.length), ctx);
}

async function resolveModel(address, ctx) {
  if (!address.startsWith('model=')) fail('未知模型地址');
  const raw = address.slice('model='.length);
  if (!raw) fail('模型地址缺少模型标识');
  const model = safeDecode(raw).trim();
  if (!model) fail('模型地址缺少模型标识');
  const data = await callTool(ctx, TOOLS.modelClass, { model }, 'OBJECT_NOT_FOUND');
  ensureModel(data);
  return { type: 'model', data };
}

function parseRegionAddress(address) {
  const match = /^region=(special|cloud|country):(.+)$/.exec(address);
  if (!match) fail('未知区域地址');
  const kind = match[1];
  const rest = match[2];
  if (kind !== 'cloud') {
    const id = safeDecode(rest).trim();
    if (!id) fail('区域地址缺少标识');
    return { kind, id };
  }
  const separator = rest.indexOf(':');
  if (separator <= 0 || separator === rest.length - 1) {
    fail('云区域地址格式应为 region=cloud:<provider>:<region>');
  }
  const provider = safeDecode(rest.slice(0, separator)).trim();
  const id = safeDecode(rest.slice(separator + 1)).trim();
  if (!provider || !id) fail('云区域地址缺少提供方或区域标识');
  return { kind, provider, id };
}

function findSpecial(data, id) {
  if (!isRecord(data.special) || !Object.prototype.hasOwnProperty.call(data.special, id)) return null;
  return {
    kind: 'special',
    id,
    description: String(data.special[id]),
    dataset_version: data.dataset_version,
  };
}

function findCountry(data, id) {
  if (!isRecord(data.country_codes) || !Object.prototype.hasOwnProperty.call(data.country_codes, id)) {
    return null;
  }
  return {
    kind: 'country',
    id,
    name: String(data.country_codes[id]),
    dataset_version: data.dataset_version,
  };
}

function findCloud(data, provider, id) {
  if (!Array.isArray(data.cloud_regions)) return null;
  const row = data.cloud_regions.find(
    (item) => item && item.provider === provider && item.region === id,
  );
  if (!row) return null;
  return {
    kind: 'cloud',
    provider: row.provider,
    id: row.region,
    name: row.name,
    dataset_version: data.dataset_version,
  };
}

function findRegion(data, parsed) {
  if (parsed.kind === 'special') return findSpecial(data, parsed.id);
  if (parsed.kind === 'cloud') return findCloud(data, parsed.provider, parsed.id);
  return findCountry(data, parsed.id);
}

async function resolveRegion(address, ctx) {
  const parsed = parseRegionAddress(address);
  const data = await callTool(ctx, TOOLS.regions, {}, 'UPSTREAM_ERROR');
  requireFields(data, ['special', 'cloud_regions', 'country_codes', 'dataset_version']);
  const item = findRegion(data, parsed);
  if (!item) fail(`未找到区域：${parsed.id}`, 'OBJECT_NOT_FOUND');
  return { type: 'region', data: item };
}

export async function resolve(address, _context, ctx) {
  if (typeof address !== 'string' || address.length === 0) fail('未知地址');
  if (address.startsWith('emission=')) return resolveEmission(address, ctx);
  if (address.startsWith('carbon=')) return resolveCarbon(address, ctx);
  if (address.startsWith('model=')) return resolveModel(address, ctx);
  if (address.startsWith('region=')) return resolveRegion(address, ctx);
  fail('未知地址');
}

function specialCandidates(data) {
  if (!isRecord(data.special)) return [];
  return Object.entries(data.special).map(([id, description]) => ({
    kind: 'special',
    id,
    label: `特殊区域 ${id}`,
    detail: String(description),
  }));
}

function cloudCandidates(data) {
  if (!Array.isArray(data.cloud_regions)) return [];
  return data.cloud_regions
    .filter((row) => row && typeof row.provider === 'string' && typeof row.region === 'string')
    .map((row) => ({
      kind: 'cloud',
      provider: row.provider,
      id: row.region,
      label: `云区域 ${row.provider}/${row.region}`,
      detail: typeof row.name === 'string' ? row.name : '',
    }));
}

function countryCandidates(data) {
  if (!isRecord(data.country_codes)) return [];
  return Object.entries(data.country_codes).map(([id, name]) => ({
    kind: 'country',
    id,
    label: `国家/地区 ${id}`,
    detail: String(name),
  }));
}

function regionCandidates(data) {
  return [...specialCandidates(data), ...cloudCandidates(data), ...countryCandidates(data)];
}

function candidateRef(candidate) {
  if (candidate.kind === 'cloud') {
    const provider = encodeURIComponent(candidate.provider);
    const id = encodeURIComponent(candidate.id);
    return `${ADAPTER}@region=cloud:${provider}:${id}`;
  }
  return `${ADAPTER}@region=${candidate.kind}:${encodeURIComponent(candidate.id)}`;
}

function cleanLine(value) {
  return String(value).replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim();
}

function candidateText(candidate) {
  const label = cleanLine(candidate.label);
  const detail = cleanLine(candidate.detail);
  return detail ? `${label}（${detail}）` : label;
}

function matchesTerms(haystack, terms) {
  const lower = haystack.toLowerCase();
  return terms.every((term) => lower.includes(term));
}

function searchRegions(data, query, limit) {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  const results = [];
  for (const candidate of regionCandidates(data)) {
    const haystack = `${candidate.label} ${candidate.id} ${candidate.provider || ''} ${candidate.detail}`;
    if (!matchesTerms(haystack, terms)) continue;
    results.push({ ref: candidateRef(candidate), text: candidateText(candidate) });
    if (results.length >= limit) break;
  }
  return results;
}

function recallLimit(options) {
  const value = Number(options && options.recallLimit);
  if (!Number.isFinite(value)) return 10;
  return Math.max(1, Math.min(50, Math.floor(value)));
}

async function runSearch(query, options, ctx) {
  const text = String(query ?? '').trim();
  if (!text) fail('查询不能为空', 'SEARCH_INVALID_QUERY');
  const data = await callTool(ctx, TOOLS.regions, {}, 'UPSTREAM_ERROR');
  return searchRegions(data, text, recallLimit(options));
}

export const engine = {
  id: `gateway.search:${ADAPTER}`,
  group: 'gateway.search',
  name: ADAPTER,
  displayName: 'SAEF 区域搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['eu-west-1', 'aws eu-west', 'ESP', 'global'],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const results = await runSearch(query, options, ctx);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        const message = error && error.message ? error.message : '搜索失败';
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message },
        };
      }
    },
  },
};
