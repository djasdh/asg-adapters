const ADAPTER_ID = 'org-swapp1990-designforyou-designfor-54679483';
const TOOL = 'browse_templates';
const AUTH_PATTERN = /unauthori[sz]ed|forbidden|auth(?:entication|orization)?|oauth|bearer|token|401|403|登录|授权/i;
const PREFERRED_KEYS = ['templates', 'items', 'results', 'data', 'catalog'];
const SKIPPED_KEYS = new Set(['categories', 'tags', 'fields']);

function isObjectLike(value) {
  return value !== null && typeof value === 'object';
}

function isPlainObject(value) {
  return isObjectLike(value) && !Array.isArray(value);
}

function isAuthMessage(message) {
  return AUTH_PATTERN.test(String(message || ''));
}

function errorMessage(error) {
  if (error instanceof Error) return error.message;
  return String(error ?? '未知错误');
}

function detailedError(error) {
  if (error?.code === 'OBJECT_AUTH_REQUIRED') return error;
  const message = errorMessage(error);
  if (isAuthMessage(message)) {
    return Object.assign(new Error(message), { code: 'OBJECT_AUTH_REQUIRED' });
  }
  return error instanceof Error ? error : new Error(message);
}

function invalidRef() {
  return Object.assign(new Error('模板地址必须为 template=<正整数序号>'), { code: 'OBJECT_INVALID_REF' });
}

function notFound(ordinal) {
  return Object.assign(new Error(`目录中不存在第 ${ordinal} 个模板`), { code: 'OBJECT_NOT_FOUND' });
}

function toResolveError(error) {
  if (error?.code === 'OBJECT_NOT_FOUND' || error?.code === 'OBJECT_AUTH_REQUIRED') return error;
  const message = errorMessage(error);
  if (isAuthMessage(message)) {
    return Object.assign(new Error(message), { code: 'OBJECT_AUTH_REQUIRED' });
  }
  return Object.assign(new Error(message), { code: 'OBJECT_UPSTREAM_ERROR' });
}

function upstreamMessage(result) {
  const parts = [];
  const structured = result?.structuredContent;
  if (isPlainObject(structured)) {
    const message = structured.message ?? structured.error;
    if (typeof message === 'string') parts.push(message);
  }
  if (Array.isArray(result?.content)) {
    for (const block of result.content) {
      if (typeof block?.text === 'string') parts.push(block.text);
    }
  }
  return parts.join(' ').trim() || '上游工具返回错误';
}

function throwFor(result) {
  const message = upstreamMessage(result);
  const error = new Error(message);
  if (isAuthMessage(message)) error.code = 'OBJECT_AUTH_REQUIRED';
  throw error;
}

function decodePayload(result) {
  if (result.structuredContent != null) return result.structuredContent;
  const blocks = Array.isArray(result.content) ? result.content : [];
  for (const block of blocks) {
    if (typeof block?.text !== 'string') continue;
    try {
      return JSON.parse(block.text);
    } catch {
      // 继续检查下一个文本块。
    }
  }
  throw new Error('上游返回内容不是可解析的 JSON');
}

function hasItemShape(value) {
  if (!isPlainObject(value)) return false;
  return ['name', 'title', 'id', 'template_id', 'templateId', 'slug', 'key']
    .some((key) => typeof value[key] === 'string' || typeof value[key] === 'number');
}

function hasItemArray(value) {
  return Array.isArray(value) && value.length > 0 && value.some(hasItemShape);
}

function objectChildren(value) {
  const preferred = PREFERRED_KEYS.map((key) => value[key]).filter(isObjectLike);
  const rest = Object.entries(value)
    .filter(([key, child]) => !PREFERRED_KEYS.includes(key) && !SKIPPED_KEYS.has(key) && isObjectLike(child))
    .map(([, child]) => child);
  return [...preferred, ...rest];
}

function findItems(payload) {
  const queue = [payload];
  const seen = new Set();
  while (queue.length > 0) {
    const value = queue.shift();
    if (!isObjectLike(value) || seen.has(value)) continue;
    seen.add(value);
    if (Array.isArray(value)) {
      if (hasItemArray(value)) return value;
      continue;
    }
    queue.push(...objectChildren(value));
  }
  return [];
}

function pick(source, keys) {
  for (const key of keys) {
    const value = source[key];
    if (value !== undefined && value !== null && value !== '') return value;
  }
  return undefined;
}

function oneLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function asText(value, fallback = '') {
  if (value === undefined || value === null) return fallback;
  return typeof value === 'string' ? value : String(value);
}

function toTags(value) {
  return Array.isArray(value) ? value.filter((tag) => typeof tag === 'string') : [];
}

function safeStringify(value) {
  try {
    return JSON.stringify(value) ?? '';
  } catch {
    return '';
  }
}

function normalize(raw, ordinal) {
  const source = isPlainObject(raw) ? raw : {};
  const id = pick(source, ['id', 'template_id', 'templateId', 'slug', 'key']);
  return {
    ordinal,
    id: id === undefined ? null : String(id),
    name: oneLine(asText(pick(source, ['name', 'title', 'label', 'slug', 'id']), `模板 ${ordinal}`)),
    description: oneLine(asText(pick(source, ['description', 'summary', 'use_case', 'useCase']), '')),
    category: oneLine(asText(pick(source, ['category', 'category_name', 'type']), '')),
    tags: toTags(pick(source, ['tags', 'keywords'])),
    details: source
  };
}

async function fetchCatalog(ctx) {
  let result;
  try {
    result = await ctx.mcp.call(TOOL, {});
  } catch (error) {
    throw detailedError(error);
  }
  if (!result || result.isError) throwFor(result || {});
  return findItems(decodePayload(result));
}

function refFor(ordinal) {
  return `${ADAPTER_ID}@template=${ordinal}`;
}

function tokenize(query) {
  return String(query ?? '').toLowerCase().split(/\s+/).filter(Boolean).slice(0, 16);
}

function itemScore(item, tokens) {
  const haystack = `${item.name} ${item.description} ${item.category} ${item.tags.join(' ')} ${safeStringify(item.details)}`.toLowerCase();
  let score = 0;
  for (const token of tokens) {
    if (haystack.includes(token)) score += 1;
  }
  return score;
}

function rankItems(items, tokens) {
  const ranked = [];
  items.forEach((raw, index) => {
    const item = normalize(raw, index + 1);
    const score = itemScore(item, tokens);
    if (score > 0) ranked.push({ item, score });
  });
  ranked.sort((left, right) => right.score - left.score || left.item.ordinal - right.item.ordinal);
  return ranked;
}

function resultText(item) {
  const category = item.category ? `[${item.category}] ` : '';
  const description = item.description ? ` — ${item.description}` : '';
  const id = item.id ? ` (id: ${item.id})` : '';
  return oneLine(`${category}${item.name}${description}${id}`).slice(0, 280);
}

export async function resolve(address, _options, ctx) {
  const match = /^template=([1-9]\d*)$/.exec(String(address ?? ''));
  if (!match) throw invalidRef();
  try {
    const ordinal = Number(match[1]);
    const items = await fetchCatalog(ctx);
    if (ordinal > items.length) throw notFound(ordinal);
    return { type: 'template', data: normalize(items[ordinal - 1], ordinal) };
  } catch (error) {
    throw toResolveError(error);
  }
}

export const engine = {
  id: 'gateway.search:designforyou',
  group: 'gateway.search',
  name: 'designforyou',
  displayName: 'DesignForYou 模板目录',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: [
        'coffee shop logo',
        'instagram sale post',
        'meditation app screenshot',
        'comic panel'
      ]
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const startedAt = Date.now();
      try {
        const tokens = tokenize(query);
        if (tokens.length === 0) {
          return { ok: true, latencyMs: Date.now() - startedAt, results: [] };
        }
        const items = await fetchCatalog(ctx);
        const ranked = rankItems(items, tokens);
        const requestedLimit = Number(options?.recallLimit);
        const limit = Math.min(Math.max(Number.isFinite(requestedLimit) && requestedLimit > 0 ? Math.floor(requestedLimit) : 20, 1), 50);
        const results = ranked.slice(0, limit).map(({ item }) => ({
          ref: refFor(item.ordinal),
          text: resultText(item)
        }));
        return { ok: true, latencyMs: Date.now() - startedAt, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - startedAt,
          error: { kind: 'api', message: errorMessage(error) }
        };
      }
    }
  }
};
