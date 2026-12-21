const ID = 'vertov-ai-video-model-pricing-radar-6899a957';
const MODEL_REF = /^model=([a-z0-9]+(?:-[a-z0-9]+)*)$/;
const API_REF = /^api=([a-z0-9]+(?:-[a-z0-9]+)*)\/(480p|720p|1080p)$/;
const VIDEO_REF = /^video=([a-z0-9]+(?:-[a-z0-9]+)*)\/(480p|720p|1080p)\/([1-9]\d{0,2})x([1-9]\d{0,5})$/;
const STOP_WORDS = new Set([
  'a', 'an', 'the', 'for', 'of', 'to', 'in', 'on', 'at', 'is', 'are', 'and', 'or',
  'with', 'show', 'me', 'all', 'any', 'right', 'now', 'please',
  'cheapest', 'cheap', 'lowest', 'best', 'top', 'price', 'prices', 'pricing',
  'cost', 'costs', 'api', 'apis', 'provider', 'providers', 'channel', 'channels',
  'compare', 'comparison', 'vs', 'official', 'aggregator', 'relay',
  'video', 'model', 'models', 'rmb', 'cny', 'usd', 'pay', 'payment', 'support',
  'per', 'second', 'seconds', 'clip', 'clips', 'generate', 'generation'
]);

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isTextPart(part) {
  return part !== null && typeof part === 'object' && typeof part.text === 'string';
}

function textContent(result) {
  if (!Array.isArray(result.content)) return '';
  return result.content.filter(isTextPart).map(part => part.text).join('\n').trim();
}

function resultPayload(result) {
  if (!result) throw new Error('上游无响应');
  if (result.isError) throw new Error(textContent(result) || '上游工具返回错误');
  if (result.structuredContent != null) return result.structuredContent;
  const text = textContent(result);
  if (!text) throw new Error('上游响应为空');
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('上游响应不是有效 JSON');
  }
}

async function callTool(ctx, tool, args) {
  let result;
  try {
    result = await ctx.mcp.call(tool, args);
  } catch (error) {
    throw new Error(error?.message || '上游调用失败');
  }
  return resultPayload(result);
}

function firstString(entry, keys) {
  for (const key of keys) {
    const value = entry[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return null;
}

function modelName(entry) {
  if (!isRecord(entry)) return null;
  return firstString(entry, ['name', 'model', 'title', 'id', 'slug']);
}

function slugify(name) {
  return String(name)
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function firstArray(value, keys) {
  for (const key of keys) {
    if (Array.isArray(value[key])) return value[key];
  }
  return null;
}

function validateModels(value) {
  const models = value.filter(entry => modelName(entry));
  if (!models.length) throw new Error('上游模型列表为空');
  return models;
}

function modelList(payload) {
  if (Array.isArray(payload)) return validateModels(payload);
  if (!isRecord(payload)) throw new Error('上游模型列表格式不符');
  const value = firstArray(payload, ['models', 'items', 'data', 'results']);
  if (!value) throw new Error('上游模型列表格式不符');
  return validateModels(value);
}

async function loadModels(ctx) {
  const payload = await callTool(ctx, 'list_supported_models', {});
  return modelList(payload);
}

function findModel(models, slug) {
  for (const entry of models) {
    const name = modelName(entry);
    if (slugify(name) === slug) return { entry, name, slug };
  }
  throw fail('OBJECT_NOT_FOUND', `未找到模型：${slug}`);
}

function modelData(found) {
  return { ...found.entry, name: found.name, slug: found.slug };
}

function assertPayload(payload, label) {
  if (payload === null || typeof payload !== 'object') {
    throw new Error(`${label}结果格式不符`);
  }
  return payload;
}

function providerRows(payload) {
  if (Array.isArray(payload)) return payload;
  if (!isRecord(payload)) return null;
  return firstArray(payload, ['providers', 'items', 'results']);
}

function buildApiData(found, resolution, payload) {
  const data = { model: found.name, resolution, comparison: payload };
  const rows = providerRows(payload);
  if (rows) data.providers = rows;
  return data;
}

async function resolveModel(address, ctx) {
  const match = MODEL_REF.exec(address);
  if (!match) throw fail('OBJECT_INVALID_REF', '模型地址格式应为 model=<slug>');
  const models = await loadModels(ctx);
  const found = findModel(models, match[1]);
  return { type: 'model', data: modelData(found) };
}

async function resolveApi(address, ctx) {
  const match = API_REF.exec(address);
  if (!match) throw fail('OBJECT_INVALID_REF', '报价对比地址格式应为 api=<model-slug>/<resolution>');
  const [, slug, resolution] = match;
  const models = await loadModels(ctx);
  const found = findModel(models, slug);
  const raw = await callTool(ctx, 'compare_model_providers', {
    model: found.name,
    resolution
  });
  const payload = assertPayload(raw, '报价对比');
  return {
    type: 'api',
    data: buildApiData(found, resolution, payload),
    links: {
      model: {
        ref: `${ID}@model=${found.slug}`,
        text: found.name
      }
    }
  };
}

async function resolveVideo(address, ctx) {
  const match = VIDEO_REF.exec(address);
  if (!match) {
    throw fail('OBJECT_INVALID_REF', '预算估算地址格式应为 video=<model-slug>/<resolution>/<seconds>x<count>');
  }
  const [, slug, resolution, rawSeconds, rawClips] = match;
  const secondsPerClip = Number(rawSeconds);
  const clipCount = Number(rawClips);
  if (secondsPerClip > 600 || clipCount > 100000) {
    throw fail('OBJECT_INVALID_REF', '单条时长或生成条数超出范围');
  }
  const models = await loadModels(ctx);
  const found = findModel(models, slug);
  const raw = await callTool(ctx, 'estimate_video_cost', {
    model: found.name,
    resolution,
    seconds_per_clip: secondsPerClip,
    clip_count: clipCount
  });
  const estimate = assertPayload(raw, '预算估算');
  return {
    type: 'video',
    data: {
      model: found.name,
      resolution,
      seconds_per_clip: secondsPerClip,
      clip_count: clipCount,
      estimate
    },
    links: {
      model: {
        ref: `${ID}@model=${found.slug}`,
        text: found.name
      },
      api: {
        ref: `${ID}@api=${found.slug}/${resolution}`,
        text: `${found.name} ${resolution} API 渠道报价对比`
      }
    }
  };
}

export async function resolve(address, options, ctx) {
  if (typeof address !== 'string') throw fail('OBJECT_INVALID_REF', '地址必须是字符串');
  if (address.startsWith('model=')) return resolveModel(address, ctx);
  if (address.startsWith('api=')) return resolveApi(address, ctx);
  if (address.startsWith('video=')) return resolveVideo(address, ctx);
  throw fail('OBJECT_INVALID_REF', `未知地址：${address}`);
}

function compact(value, max) {
  const text = JSON.stringify(value);
  if (!text) return '';
  if (text.length > max) return `${text.slice(0, max - 1)}…`;
  return text;
}

function isUsefulTerm(term) {
  return Boolean(term) && !STOP_WORDS.has(term) && !/^(480p|720p|1080p)$/.test(term);
}

function queryTerms(query) {
  const prepared = String(query)
    .toLowerCase()
    .replace(/可灵/g, ' kling ')
    .replace(/价格|报价|对比|比较|最便宜|最低|多少钱|渠道|官方|视频|模型|支持|支付|人民币|美元|哪个|有哪些|和|与|的/g, ' ');
  return prepared.split(/[^\p{L}\p{N}]+/u).filter(isUsefulTerm);
}

function matchesTerms(name, terms) {
  const haystack = `${name} ${slugify(name)}`.toLowerCase();
  return terms.every(term => haystack.includes(term));
}

function searchResult(name, entry, resolution) {
  const slug = slugify(name);
  const summary = compact(entry, 360);
  if (resolution) {
    return {
      ref: `${ID}@api=${slug}/${resolution}`,
      text: `${name} · ${resolution} API 渠道报价对比；模型快照：${summary}`
    };
  }
  return {
    ref: `${ID}@model=${slug}`,
    text: `${name}；模型快照：${summary}`
  };
}

function collectResults(models, terms, resolution, limit) {
  const results = [];
  for (const entry of models) {
    const name = modelName(entry);
    if (!matchesTerms(name, terms)) continue;
    results.push(searchResult(name, entry, resolution));
    if (results.length >= limit) break;
  }
  return results;
}

function searchLimit(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return 8;
  return Math.min(Math.floor(n), 20);
}

function optionsRecallLimit(options) {
  return options == null ? undefined : options.recallLimit;
}

function findResolution(text) {
  const match = /(480p|720p|1080p)/.exec(text.toLowerCase());
  return match ? match[1] : null;
}

function errorMessage(error, fallback) {
  if (error && typeof error.message === 'string' && error.message) return error.message;
  return fallback;
}

async function runSearch(query, options, ctx) {
  const started = Date.now();
  try {
    const text = String(query).trim();
    const terms = queryTerms(text);
    if (!text || terms.length === 0) throw new Error('请输入要查询的视频模型名称');
    const models = await loadModels(ctx);
    const resolution = findResolution(text);
    const limit = searchLimit(optionsRecallLimit(options));
    const results = collectResults(models, terms, resolution, limit);
    if (results.length === 0) throw new Error('未找到匹配的视频模型');
    return { ok: true, latencyMs: Date.now() - started, results };
  } catch (error) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      error: { kind: 'api', message: errorMessage(error, '搜索失败') }
    };
  }
}

export const engine = {
  id: 'gateway.search:vertov-ai-video-model-pricing-radar-6899a957',
  group: 'gateway.search',
  name: 'vertov-video-pricing',
  displayName: 'Vertov 视频模型价格',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: [
        'Wan 3 720p 价格',
        'Seedance 2.5 1080p 渠道对比',
        'Kling 4.5 报价'
      ]
    }
  ],
  runtime: {
    kind: 'search',
    search: runSearch
  }
};
