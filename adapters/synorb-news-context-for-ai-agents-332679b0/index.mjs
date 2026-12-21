const ADAPTER_ID = 'synorb-news-context-for-ai-agents-332679b0';

const UPSTREAM = Object.freeze({
  search: 'synorb-stream-search',
  manifests: 'synorb-manifests'
});

const RESULT_ARRAY_KEYS = ['streams', 'results', 'matches', 'records', 'items', 'data', 'catalog'];
const PODCAST_RE = /\b(podcast|audio|show|episode)\b/i;
const COMPANY_RE = /\b(company|organisation|organization|issuer|firm|corporate|business|bank|fund|vc|startup|enterprise)\b/i;
const AUTH_RE = /\b(401|403)\b|unauthori[sz]ed|forbidden|authentication|authorization|synorb key|bearer|sign[ -]?in/i;

function coded(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function oneLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function slugify(value) {
  return String(value ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function contentText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  const parts = [];
  for (const block of content) {
    if (typeof block?.text === 'string') parts.push(block.text);
  }
  return parts.join('\n').trim();
}

function upstreamError(result) {
  const message = contentText(result) || '上游工具调用失败';
  return AUTH_RE.test(message)
    ? coded('OBJECT_AUTH_REQUIRED', message)
    : coded('UPSTREAM_ERROR', message);
}

async function callUpstream(ctx, tool, args, signal) {
  try {
    if (!ctx?.mcp || typeof ctx.mcp.call !== 'function') {
      throw coded('UPSTREAM_UNAVAILABLE', '网关未提供 MCP 调用能力');
    }
    const result = signal
      ? await ctx.mcp.call(tool, args, { signal })
      : await ctx.mcp.call(tool, args);
    if (result?.isError) throw upstreamError(result);
    return result;
  } catch (error) {
    if (error?.code) throw error;
    const message = oneLine(error?.message || String(error)) || '上游调用失败';
    if (AUTH_RE.test(message)) throw coded('OBJECT_AUTH_REQUIRED', message);
    throw coded('UPSTREAM_ERROR', message);
  }
}

function readPayload(result) {
  const structured = result?.structuredContent;
  if (structured !== undefined && structured !== null) return structured;
  const text = contentText(result);
  if (!text) throw coded('UPSTREAM_INVALID_RESPONSE', '上游没有返回可解析内容');
  try {
    return JSON.parse(text);
  } catch {
    throw coded('UPSTREAM_INVALID_RESPONSE', '上游返回的文本不是 JSON');
  }
}

async function readTool(ctx, tool, args, signal) {
  const result = await callUpstream(ctx, tool, args, signal);
  return readPayload(result);
}

function findArray(node, key) {
  const queue = [[node, 0]];
  while (queue.length) {
    const [current, depth] = queue.shift();
    if (!isObject(current) || depth > 4) continue;
    const value = current[key];
    if (Array.isArray(value)) return value;
    for (const child of Object.values(current)) {
      if (isObject(child)) queue.push([child, depth + 1]);
    }
  }
  return null;
}

function unwrapStream(item) {
  if (!isObject(item)) return null;
  if (isObject(item.stream)) return item.stream;
  if (isObject(item.node)) return item.node;
  return item;
}

function firstString(record, keys) {
  for (const key of keys) {
    const value = record?.[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

function firstScalar(record, keys) {
  for (const key of keys) {
    const value = record?.[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  }
  return '';
}

function streamId(record) {
  return firstScalar(record, ['id', 'stream_id', 'streamId', 'uuid']);
}

function streamSlug(record) {
  return firstString(record, ['slug', 'handle', 'path_segment', 'pathSegment']);
}

function streamName(record) {
  return firstString(record, ['name', 'title', 'display_name', 'displayName', 'label']);
}

function streamKey(record) {
  const slug = streamSlug(record);
  if (slug) return slug;
  const id = streamId(record);
  if (id) return id;
  const name = streamName(record);
  return name ? slugify(name) : '';
}

function flattenStrings(value, out = []) {
  if (typeof value === 'string') {
    out.push(value);
    return out;
  }
  if (Array.isArray(value)) {
    for (const item of value) flattenStrings(item, out);
    return out;
  }
  if (isObject(value)) {
    for (const key of ['name', 'slug', 'label', 'value']) {
      if (typeof value[key] === 'string') out.push(value[key]);
    }
  }
  return out;
}

function streamKind(record) {
  const fields = ['type', 'kind', 'stream_type', 'streamType', 'category', 'entity_type', 'entityType', 'subtype', 'tags', 'labels'];
  const text = fields.flatMap((field) => flattenStrings(record?.[field])).join(' ').toLowerCase();
  if (PODCAST_RE.test(text) || record?.podcast === true || record?.feed_url || record?.feedUrl) return 'podcast';
  if (COMPANY_RE.test(text) || record?.ticker || record?.exchange || record?.cik || record?.lei) return 'company';
  return null;
}

function looksLikeStream(record) {
  return Boolean(record && streamName(record) && streamKey(record));
}

function pickRecords(payload) {
  if (Array.isArray(payload)) {
    return payload.map(unwrapStream).filter(looksLikeStream);
  }
  for (const key of RESULT_ARRAY_KEYS) {
    const rows = findArray(payload, key);
    if (!rows) continue;
    const records = rows.map(unwrapStream).filter(looksLikeStream);
    if (records.length) return records;
  }
  return [];
}

function recordIdentity(record) {
  return streamId(record) || streamKey(record);
}

function uniqueStreams(records) {
  const seen = new Set();
  const output = [];
  for (const record of records) {
    const identity = recordIdentity(record).toLowerCase();
    if (seen.has(identity)) continue;
    seen.add(identity);
    output.push(record);
  }
  return output;
}

function sameStream(record, key) {
  const wanted = String(key).toLowerCase();
  if (streamKey(record).toLowerCase() === wanted) return true;
  const name = streamName(record);
  return Boolean(name) && slugify(name) === slugify(key);
}

function describeStream(record) {
  const name = streamName(record) || streamKey(record);
  const description = firstString(record, ['description', 'summary', 'tagline', 'about']);
  return oneLine(description ? `${name}：${description}` : name).slice(0, 500);
}

function streamToResult(record) {
  const type = streamKind(record);
  const key = streamKey(record);
  if (!type || !key) return null;
  return {
    ref: `${ADAPTER_ID}@${type}=${encodeURIComponent(key)}`,
    text: describeStream(record)
  };
}

function searchLimit(options) {
  const value = Number(options?.recallLimit);
  if (!Number.isFinite(value) || value <= 0) return 10;
  return Math.min(Math.floor(value), 30);
}

function decodePart(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    throw coded('OBJECT_INVALID_REF', '地址编码无效');
  }
}

function parseNews(rest) {
  const mark = rest.indexOf('?');
  const sourceRaw = mark === -1 ? rest : rest.slice(0, mark);
  if (!sourceRaw) throw coded('OBJECT_INVALID_REF', 'news 地址缺少来源名');
  const source = decodePart(sourceRaw);
  const params = new URLSearchParams(mark === -1 ? '' : rest.slice(mark + 1));
  for (const key of params.keys()) {
    if (key !== 'form') throw coded('OBJECT_INVALID_REF', `news 地址不支持参数 ${key}`);
  }
  const forms = params.getAll('form');
  if (forms.length > 1) throw coded('OBJECT_INVALID_REF', 'news 地址只能指定一个 form');
  const form = (forms[0] || '').trim();
  if (form && !/^[A-Za-z0-9-]{1,16}$/.test(form)) {
    throw coded('OBJECT_INVALID_REF', 'form 参数格式无效');
  }
  return { type: 'news', source: source.trim(), form };
}

function parseAddress(address) {
  const raw = String(address ?? '');
  const eq = raw.indexOf('=');
  if (eq <= 0) {
    throw coded('OBJECT_INVALID_REF', '地址必须为 company=<流键>、podcast=<流键> 或 news=<来源>[?form=<表单>]');
  }
  const type = raw.slice(0, eq);
  const rest = raw.slice(eq + 1);
  if (type === 'company' || type === 'podcast') {
    if (!rest || /[?&]/.test(rest)) throw coded('OBJECT_INVALID_REF', '流地址不能包含查询参数');
    return { type, key: decodePart(rest) };
  }
  if (type === 'news') return parseNews(rest);
  throw coded('OBJECT_INVALID_REF', `未知对象类型 ${type}`);
}

async function findExactStream(ctx, key, signal) {
  const query = oneLine(key.replace(/[-_]+/g, ' '));
  if (!query) throw coded('OBJECT_INVALID_REF', '流键不能为空');
  const payload = await readTool(ctx, UPSTREAM.search, { query }, signal);
  const matches = pickRecords(payload).filter((record) => sameStream(record, key));
  const unique = uniqueStreams(matches);
  if (!unique.length) throw coded('OBJECT_NOT_FOUND', `未找到与 ${key} 精确匹配的流`);
  if (unique.length > 1) throw coded('OBJECT_AMBIGUOUS', `流 ${key} 的精确匹配不唯一`);
  return unique[0];
}

function newsLink(name, key) {
  const source = name || key;
  return {
    news: {
      ref: `${ADAPTER_ID}@news=${encodeURIComponent(source)}`,
      text: '该对象作为命名来源的引用新闻页；读取 Manifest 需要 Synorb Key'
    }
  };
}

async function resolveStream(ctx, type, key, signal) {
  const record = await findExactStream(ctx, key, signal);
  if (streamKind(record) !== type) {
    throw coded('OBJECT_NOT_FOUND', `流 ${key} 不是 ${type} 类型`);
  }
  const actualKey = streamKey(record);
  const address = `${ADAPTER_ID}@${type}=${encodeURIComponent(actualKey)}`;
  return {
    type,
    data: record,
    links: newsLink(streamName(record), actualKey)
  };
}

async function resolveNews(ctx, parsed, signal) {
  const args = { source: parsed.source };
  if (parsed.form) args.sec_form = parsed.form;
  const payload = await readTool(ctx, UPSTREAM.manifests, args, signal);
  const data = Array.isArray(payload) ? { items: payload } : payload;
  if (!isObject(data)) throw coded('UPSTREAM_INVALID_RESPONSE', 'Manifest 响应不是对象');
  return { type: 'news', data };
}

export async function resolve(address, { signal } = {}, ctx) {
  const parsed = parseAddress(address);
  if (parsed.type === 'news') return resolveNews(ctx, parsed, signal);
  return resolveStream(ctx, parsed.type, parsed.key, signal);
}

export const engine = {
  id: 'gateway.search:synorb',
  group: 'gateway.search',
  name: 'synorb',
  displayName: 'Synorb 公司与播客流',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['NVIDIA', 'Federal Reserve', 'Apple 8-K']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const q = oneLine(query);
        if (!q) {
          return {
            ok: false,
            latencyMs: Date.now() - started,
            error: { kind: 'api', message: '查询不能为空' }
          };
        }
        const payload = await readTool(ctx, UPSTREAM.search, { query: q }, options?.signal);
        const limit = searchLimit(options);
        const results = [];
        for (const record of pickRecords(payload)) {
          const item = streamToResult(record);
          if (!item || results.some((entry) => entry.ref === item.ref)) continue;
          results.push(item);
          if (results.length >= limit) break;
        }
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: oneLine(error?.message || '搜索失败') }
        };
      }
    }
  }
};
