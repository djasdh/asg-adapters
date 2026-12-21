export const id = 'aiboom-ai-studio-84a16679';

const SOURCE = 'aiboom_ai_studio_84a16679_catalog';
const GROUPS = ['video', 'image', 'music'];
const GENERIC_TERMS = new Set(['model', 'models', '模型']);
const SYNONYMS = [
  ['视频', 'video'],
  ['影片', 'video'],
  ['图片', 'image'],
  ['图像', 'image'],
  ['音乐', 'music'],
  ['音频', 'music'],
];
const AUTH_RE = /\b(401|403)\b|unauthori[sz]ed|forbidden|authentication|authorization|oauth/i;

function codedError(code, message) {
  return Object.assign(new Error(message), { code });
}

function invalidRef() {
  return codedError('OBJECT_INVALID_REF', '未知地址，应为 model=<modelId>');
}

function isRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function toEntry(raw) {
  if (typeof raw !== 'string') return raw;
  return { id: raw, name: raw };
}

function firstString(object, keys) {
  for (const key of keys) {
    const value = object[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

function fallback(primary, secondary) {
  return primary || secondary;
}

function addModel(out, raw, category) {
  const entry = toEntry(raw);
  if (!isRecord(entry)) return;
  const modelId = firstString(entry, ['id', 'modelId', 'model_id', 'slug', 'key']);
  if (!modelId) return;
  const name = fallback(firstString(entry, ['name', 'title', 'label']), modelId);
  const ownCategory = firstString(entry, ['category', 'type', 'kind', 'modality']);
  out.push({
    ...entry,
    id: modelId,
    name,
    category: fallback(ownCategory, category).toLowerCase(),
  });
}

function collectGroup(out, value, category) {
  if (Array.isArray(value)) {
    value.forEach((item) => addModel(out, item, category));
    return;
  }
  if (!isRecord(value)) return;
  const list = fallback(value.models, value.items);
  if (Array.isArray(list)) list.forEach((item) => addModel(out, item, category));
}

function collectContainer(out, value, category) {
  if (Array.isArray(value)) {
    value.forEach((item) => addModel(out, item, category));
    return;
  }
  if (!isRecord(value)) return;
  for (const group of GROUPS) collectGroup(out, value[group], group);
  const items = fallback(value.items, value.models);
  if (Array.isArray(items)) items.forEach((item) => addModel(out, item, category));
}

function dedupeModels(models) {
  const seen = new Set();
  const out = [];
  for (const model of models) {
    if (seen.has(model.id)) continue;
    seen.add(model.id);
    out.push(model);
  }
  return out;
}

function normalizeCatalog(raw) {
  const out = [];
  if (Array.isArray(raw)) {
    raw.forEach((item) => addModel(out, item, ''));
    return dedupeModels(out);
  }
  if (!isRecord(raw)) return out;
  for (const group of GROUPS) collectGroup(out, raw[group], group);
  collectContainer(out, raw.models, '');
  collectContainer(out, raw.catalog, '');
  return dedupeModels(out);
}

function resultText(result) {
  const content = result?.content;
  if (!Array.isArray(content)) return '';
  return content
    .map((part) => (typeof part?.text === 'string' ? part.text : ''))
    .filter(Boolean)
    .join('\n')
    .trim();
}

function isAuthText(text) {
  return AUTH_RE.test(String(text ?? ''));
}

function parseJson(value) {
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    throw codedError('OBJECT_UNAVAILABLE', 'catalog 返回内容不是合法 JSON');
  }
}

function parseResult(result) {
  if (result?.isError) {
    const message = resultText(result) || 'catalog 调用失败';
    const code = isAuthText(message) ? 'OBJECT_AUTH_REQUIRED' : 'OBJECT_UNAVAILABLE';
    throw codedError(code, message);
  }
  const structured = result?.structuredContent;
  if (structured !== undefined && structured !== null) return parseJson(structured);
  return parseJson(resultText(result));
}

async function callCatalog(ctx, signal) {
  const result = signal
    ? await ctx.mcp.call(SOURCE, {}, { signal })
    : await ctx.mcp.call(SOURCE, {});
  return parseResult(result);
}

function errorText(error) {
  return [error?.code, error?.message].filter(Boolean).join(' ').trim();
}

function isAuthError(error) {
  if (error?.code === 'OBJECT_AUTH_REQUIRED') return true;
  return isAuthText(errorText(error));
}

function rethrowResolve(error) {
  const code = error?.code;
  if (code === 'OBJECT_NOT_FOUND' || code === 'OBJECT_INVALID_REF') throw error;
  const resolveCode = isAuthError(error) ? 'OBJECT_AUTH_REQUIRED' : 'OBJECT_UNAVAILABLE';
  throw codedError(resolveCode, errorText(error) || 'catalog 读取失败');
}

function parseModelRef(address) {
  const text = typeof address === 'string' ? address : '';
  const match = /^model=(.+)$/.exec(text);
  if (!match) throw invalidRef();
  let modelId;
  try {
    modelId = decodeURIComponent(match[1]).trim();
  } catch {
    throw invalidRef();
  }
  if (!modelId) throw invalidRef();
  return modelId;
}

export async function resolve(address, context = {}, ctx) {
  const modelId = parseModelRef(address);
  try {
    const models = normalizeCatalog(await callCatalog(ctx, context?.signal));
    const model = models.find((item) => item.id === modelId);
    if (!model) throw codedError('OBJECT_NOT_FOUND', `未找到模型：${modelId}`);
    return { type: 'model', data: model };
  } catch (error) {
    rethrowResolve(error);
  }
}

function modelText(model) {
  return JSON.stringify(model).replace(/\s+/g, ' ').trim();
}

function parseTerms(query) {
  return String(query ?? '')
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
}

function termVariants(term) {
  const lower = term.toLowerCase();
  if (GENERIC_TERMS.has(lower)) return [''];
  const variants = [lower];
  for (const [needle, replacement] of SYNONYMS) {
    if (lower.includes(needle)) variants.push(replacement);
  }
  if (lower.includes('模型')) variants.push(lower.replaceAll('模型', '').trim());
  return variants;
}

function matchesTerm(haystack, term) {
  return termVariants(term).some((variant) => haystack.includes(variant));
}

function filterModels(models, terms) {
  return models.filter((model) => {
    const haystack = modelText(model).toLowerCase();
    return terms.every((term) => matchesTerm(haystack, term));
  });
}

function resultLimit(value, defaultValue) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return defaultValue;
  return Math.min(Math.floor(number), 50);
}

function buildResults(models, limit) {
  return models.slice(0, limit).map((model) => ({
    ref: `${id}@model=${encodeURIComponent(model.id)}`,
    text: modelText(model).slice(0, 800),
  }));
}

function searchError(error) {
  return {
    kind: 'api',
    message: errorText(error) || 'catalog 读取失败',
  };
}

async function search(query, options, ctx) {
  const startedAt = Date.now();
  try {
    const terms = parseTerms(query);
    if (terms.length === 0) {
      return { ok: true, latencyMs: Date.now() - startedAt, results: [] };
    }
    const catalog = await callCatalog(ctx, options?.signal);
    const matches = filterModels(normalizeCatalog(catalog), terms);
    const results = buildResults(matches, resultLimit(options?.recallLimit, 10));
    return { ok: true, latencyMs: Date.now() - startedAt, results };
  } catch (error) {
    return { ok: false, latencyMs: Date.now() - startedAt, error: searchError(error) };
  }
}

export const engine = {
  id: `gateway.search:${id}`,
  group: 'gateway.search',
  name: id,
  displayName: 'aiboom AI Studio 模型目录',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: [
        'vivix video',
        'nano banana image',
        'suno music',
        '视频 模型',
        '图片 模型',
      ],
    },
  ],
  runtime: { kind: 'search', search },
};
