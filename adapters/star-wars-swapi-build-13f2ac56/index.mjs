const ADAPTER_ID = 'star-wars-swapi-build-13f2ac56';
const ENGINE_ID = `gateway.search:${ADAPTER_ID}`;

const RESOURCES = Object.freeze({
  film: 'FILMS',
  person: 'PEOPLE',
  planet: 'PLANETS',
  species: 'SPECIES',
  starship: 'STARSHIPS',
  vehicle: 'VEHICLES',
});

const LABELS = Object.freeze({
  film: '电影',
  person: '人物',
  planet: '星球',
  species: '物种',
  starship: '飞船',
  vehicle: '载具',
});

const ENTITY_RE = /^(film|person|planet|species|starship|vehicle)=([1-9]\d*)$/;
const ID_RE = /\/([1-9]\d*)\/?$/;
const OMIT_FIELDS = new Set([
  'url', 'name', 'title', 'created', 'edited', 'homeworld',
  'films', 'species', 'starships', 'vehicles', 'people', 'planets',
  'characters', 'residents', 'pilots',
]);

function errorWithCode(code, message) {
  return Object.assign(new Error(message), { code });
}

function codeForMessage(message) {
  if (/not\s*found|\b404\b|unknown|未找到|不存在/i.test(message)) {
    return 'OBJECT_NOT_FOUND';
  }
  if (/auth|unauthori[sz]ed|forbidden|\b401\b|\b403\b|api[\s_-]*key|token/i.test(message)) {
    return 'OBJECT_AUTH_REQUIRED';
  }
  return undefined;
}

function errorForMessage(message) {
  const code = codeForMessage(message);
  return code ? errorWithCode(code, message) : new Error(message);
}

function contentText(result) {
  if (!Array.isArray(result?.content)) return '';
  return result.content
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n');
}

function parseJson(text) {
  if (!text) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function readToolResult(result) {
  if (!result) throw new Error('上游未返回结果');
  if (result.isError) {
    throw errorForMessage(contentText(result) || '上游工具返回错误');
  }
  if (result.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }
  const parsed = parseJson(contentText(result));
  if (parsed === undefined) throw new Error('无法解析上游响应');
  return parsed;
}

async function callTool(toolName, args, ctx) {
  let result;
  try {
    result = await ctx.mcp.call(toolName, args);
  } catch (cause) {
    throw errorForMessage(cause?.message || '上游调用失败');
  }
  return readToolResult(result);
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function unwrapEntity(value, depth = 0) {
  if (Array.isArray(value)) {
    if (value.length === 0) {
      throw errorWithCode('OBJECT_NOT_FOUND', '上游未返回对象');
    }
    return unwrapEntity(value[0], depth + 1);
  }
  if (!isRecord(value)) throw new Error('上游对象格式无效');
  if (typeof value.url === 'string') return value;
  if (depth < 2) {
    for (const key of ['result', 'data', 'entity', 'item']) {
      if (key in value) return unwrapEntity(value[key], depth + 1);
    }
  }
  if (typeof value.name === 'string' || typeof value.title === 'string') return value;
  throw new Error('上游对象格式无效');
}

function isIdTypeError(message) {
  if (/not\s*found|\b404\b/i.test(message)) return false;
  return /type|integer|\bint\b|string|expected|schema|invalid/i.test(message);
}

async function getEntity(type, id, ctx) {
  const resource = RESOURCES[type];
  const numeric = Number(id);
  const candidates = Number.isSafeInteger(numeric) ? [numeric, id] : [id];
  let lastError;
  for (const value of candidates) {
    try {
      const payload = await callTool('star_wars_get', { resource, id: value }, ctx);
      return unwrapEntity(payload);
    } catch (error) {
      lastError = error;
      if (!isIdTypeError(error?.message || '')) throw error;
    }
  }
  throw lastError;
}

function ensureActive(signal) {
  if (signal?.aborted) throw new Error('请求已取消');
}

export async function resolve(address, options, ctx) {
  const match = ENTITY_RE.exec(address);
  if (!match) throw errorWithCode('OBJECT_INVALID_REF', '未知地址');
  ensureActive(options?.signal);
  const data = await getEntity(match[1], match[2], ctx);
  ensureActive(options?.signal);
  return { type: match[1], data };
}

function findRecords(value, depth = 0) {
  if (Array.isArray(value)) return value;
  if (!isRecord(value) || depth > 3) return null;
  for (const key of ['results', 'items', 'data', 'result', 'records']) {
    if (key in value) {
      const found = findRecords(value[key], depth + 1);
      if (found) return found;
    }
  }
  return null;
}

function searchRecords(payload) {
  const records = findRecords(payload);
  if (!records) throw new Error('上游搜索响应缺少结果数组');
  return records.filter(isRecord);
}

function cleanText(value, max = 240) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

function detailText(record) {
  return Object.entries(record)
    .filter(([key, value]) => !OMIT_FIELDS.has(key) && (typeof value === 'string' || typeof value === 'number'))
    .slice(0, 4)
    .map(([key, value]) => `${key}=${cleanText(value, 60)}`)
    .join('；');
}

function toHit(record, type) {
  const idMatch = ID_RE.exec(typeof record.url === 'string' ? record.url : '');
  if (!idMatch) return null;
  const id = idMatch[1];
  const title = cleanText(record.title ?? record.name ?? '', 160);
  const details = detailText(record);
  const suffix = details ? `；${details}` : '';
  return {
    ref: `${ADAPTER_ID}@${type}=${id}`,
    text: `${LABELS[type]}：${title || `ID ${id}`}（${type}=${id}）${suffix}`,
  };
}

async function searchResource(type, query, ctx) {
  const payload = await callTool(
    'star_wars_search',
    { resource: RESOURCES[type], query },
    ctx,
  );
  return searchRecords(payload)
    .map((record) => toHit(record, type))
    .filter(Boolean);
}

function resolveLimit(value) {
  return Number.isInteger(value) && value > 0 ? value : 20;
}

function interleave(groups, limit) {
  const output = [];
  let index = 0;
  let added = true;
  while (output.length < limit && added) {
    added = false;
    for (const group of groups) {
      if (output.length >= limit) break;
      if (index < group.length) {
        output.push(group[index]);
        added = true;
      }
    }
    index += 1;
  }
  return output;
}

async function runSearch(query, options, ctx) {
  const started = Date.now();
  try {
    if (typeof query !== 'string' || !query.trim()) {
      return {
        ok: false,
        latencyMs: Date.now() - started,
        error: { kind: 'api', message: '搜索词不能为空' },
      };
    }
    ensureActive(options?.signal);
    const types = Object.keys(RESOURCES);
    const settled = await Promise.allSettled(
      types.map((type) => searchResource(type, query.trim(), ctx)),
    );
    ensureActive(options?.signal);
    const groups = settled
      .filter((item) => item.status === 'fulfilled')
      .map((item) => item.value);
    if (groups.length === 0) {
      throw settled[0]?.reason || new Error('上游搜索失败');
    }
    const results = interleave(groups, resolveLimit(options?.recallLimit));
    return { ok: true, latencyMs: Date.now() - started, results };
  } catch (error) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      error: { kind: 'api', message: error?.message || '搜索失败' },
    };
  }
}

export const engine = {
  id: ENGINE_ID,
  group: 'gateway.search',
  name: 'star-wars',
  displayName: '星球大战（SWAPI.build）',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['Luke Skywalker', 'Tatooine', 'A New Hope'],
    },
  ],
  runtime: {
    kind: 'search',
    search: (query, options, ctx) => runSearch(query, options, ctx),
  },
};
