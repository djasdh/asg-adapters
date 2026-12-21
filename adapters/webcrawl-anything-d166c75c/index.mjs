const ADAPTER_ID = 'webcrawl-anything-d166c75c';
const REF_PREFIX = `${ADAPTER_ID}@`;
const SOURCE_SEARCH = 'webcrawl_anything_d166c75c_search';
const SOURCE_MAP = 'webcrawl_anything_d166c75c_map';
const SOURCE_READ = 'webcrawl_anything_d166c75c_read';
const ARRAY_KEYS = ['results', 'items', 'urls', 'links', 'web', 'pages', 'hits', 'data'];

function invalidRef(message) {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function isRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function normalizeHttpUrl(raw) {
  let parsed;
  try {
    parsed = new URL(String(raw));
  } catch {
    throw invalidRef('URL 格式无效');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw invalidRef('仅支持 http 或 https URL');
  }
  return parsed.href;
}

function parseRef(address, type) {
  const prefix = `${type}=`;
  if (!address.startsWith(prefix)) throw invalidRef('未知地址');
  let raw;
  try {
    raw = decodeURIComponent(address.slice(prefix.length));
  } catch {
    throw invalidRef('地址编码无效');
  }
  return normalizeHttpUrl(raw);
}

function pageRef(url) {
  return `${REF_PREFIX}page=${encodeURIComponent(url)}`;
}

function contentText(result) {
  if (!result || !Array.isArray(result.content)) return '';
  return result.content
    .filter((item) => item && item.type === 'text' && typeof item.text === 'string')
    .map((item) => item.text)
    .join('\n')
    .trim();
}

async function invoke(ctx, name, args) {
  const result = await ctx.mcp.call(name, args);
  const text = contentText(result);
  if (result?.isError) throw new Error(text || '上游工具返回错误');
  if (result?.structuredContent !== undefined && result?.structuredContent !== null) {
    return { data: result.structuredContent, text };
  }
  if (!text) return { data: null, text: '' };
  try {
    return { data: JSON.parse(text), text };
  } catch {
    return { data: null, text };
  }
}

function pickArray(value, depth = 0) {
  if (Array.isArray(value)) return value;
  if (depth >= 2) return null;
  if (!isRecord(value)) return null;
  for (const key of ARRAY_KEYS) {
    const found = pickArray(value[key], depth + 1);
    if (found) return found;
  }
  return null;
}

function firstString(...values) {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

function oneLine(value, max = 600) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  if (text.length <= max) return text;
  return `${text.slice(0, max - 1)}…`;
}

function searchItem(entry, seen) {
  if (!isRecord(entry)) return null;
  const raw = firstString(entry.url, entry.link, entry.href);
  if (!raw) return null;
  let url;
  try {
    url = normalizeHttpUrl(raw);
  } catch {
    return null;
  }
  if (seen.has(url)) return null;
  seen.add(url);
  const title = firstString(entry.title, entry.name) || url;
  const snippet = firstString(entry.snippet, entry.description, entry.content, entry.summary, entry.text);
  return { ref: pageRef(url), text: oneLine(snippet ? `${title} — ${snippet}` : `${title} — ${url}`, 900) };
}

function searchItems(entries) {
  const seen = new Set();
  const out = [];
  for (const entry of entries) {
    const item = searchItem(entry, seen);
    if (item) out.push(item);
  }
  return out;
}

function addTextItem(out, seen, title, raw) {
  let url;
  try {
    url = normalizeHttpUrl(raw);
  } catch {
    return;
  }
  if (seen.has(url)) return;
  seen.add(url);
  out.push({ ref: pageRef(url), text: oneLine(title ? `${title} — ${url}` : url, 900) });
}

function urlsFromText(text) {
  const out = [];
  const seen = new Set();
  const re = /https?:\/\/[^\s<>"')\]]+/g;
  let match;
  while ((match = re.exec(String(text || ''))) !== null) {
    const raw = match[0].replace(/[.,;:]+$/, '');
    let url;
    try {
      url = normalizeHttpUrl(raw);
    } catch {
      continue;
    }
    if (seen.has(url)) continue;
    seen.add(url);
    out.push(url);
  }
  return out;
}

function searchItemsFromText(text) {
  const out = [];
  const seen = new Set();
  const markdownLink = /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g;
  let match;
  while ((match = markdownLink.exec(String(text || ''))) !== null) {
    addTextItem(out, seen, match[1], match[2]);
  }
  if (out.length === 0) {
    for (const url of urlsFromText(text)) addTextItem(out, seen, url, url);
  }
  return out;
}

function normalizeSearch(data, text, limit) {
  const dataArr = Array.isArray(data) ? data : pickArray(data);
  const items = dataArr ? searchItems(dataArr) : searchItemsFromText(text);
  if (dataArr && dataArr.length > 0 && items.length === 0) {
    throw new Error('上游搜索响应中没有可解析的网页结果');
  }
  return limit > 0 ? items.slice(0, limit) : items;
}

function entryUrl(entry) {
  if (typeof entry === 'string') return { raw: entry, title: '' };
  if (!isRecord(entry)) return null;
  return {
    raw: firstString(entry.url, entry.link, entry.loc, entry.href),
    title: firstString(entry.title, entry.name) || ''
  };
}

function mapItem(entry, seen) {
  const parsed = entryUrl(entry);
  if (!parsed || !parsed.raw) return null;
  let url;
  try {
    url = normalizeHttpUrl(parsed.raw);
  } catch {
    return null;
  }
  if (seen.has(url)) return null;
  seen.add(url);
  return { ref: pageRef(url), text: oneLine(parsed.title ? `${parsed.title} — ${url}` : url, 500) };
}

function mapItems(entries) {
  const seen = new Set();
  const out = [];
  for (const entry of entries) {
    const item = mapItem(entry, seen);
    if (item) out.push(item);
  }
  return out;
}

function normalizeMap(data, text) {
  const dataArr = Array.isArray(data) ? data : pickArray(data);
  const entries = dataArr || urlsFromText(text).map((url) => ({ url }));
  if (!entries || entries.length === 0) {
    if (dataArr) return [];
    throw new Error('上游地图响应中没有可解析的 URL');
  }
  const items = mapItems(entries);
  if (dataArr && items.length === 0) {
    throw new Error('上游地图响应中没有可解析的 URL');
  }
  return items;
}

function normalizePage(data, text, url) {
  if (isRecord(data) && Object.keys(data).length > 0) {
    return { ...data, url: data.url ?? url };
  }
  if (typeof data === 'string' && data.trim()) return { url, markdown: data };
  if (text) return { url, markdown: text };
  throw new Error('网页内容为空');
}

async function resolveMap(address, ctx) {
  const url = parseRef(address, 'map');
  const { data, text } = await invoke(ctx, SOURCE_MAP, { url });
  const items = normalizeMap(data, text);
  return { type: 'map', data: { url, items, total: items.length } };
}

async function resolvePage(address, ctx) {
  const url = parseRef(address, 'page');
  const { data, text } = await invoke(ctx, SOURCE_READ, { url });
  return { type: 'page', data: normalizePage(data, text, url) };
}

export async function resolve(address, { signal, version }, ctx) {
  if (typeof address !== 'string') throw invalidRef('地址必须是字符串');
  if (address.startsWith('map=')) return resolveMap(address, ctx);
  if (address.startsWith('page=')) return resolvePage(address, ctx);
  throw invalidRef('未知地址');
}

function toLimit(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return 0;
  return Math.min(Math.floor(number), 50);
}

function searchErrorMessage(error) {
  const raw = error && typeof error.message === 'string' ? error.message : '';
  return oneLine(raw || '搜索失败', 300);
}

export const engine = {
  id: 'gateway.search:webcrawl-anything-d166c75c',
  group: 'gateway.search',
  name: 'webcrawl',
  displayName: 'Webcrawl Anything 网页搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['Model Context Protocol 规范', 'CVE-2024-3094 修复版本']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const startedAt = Date.now();
      try {
        const target = String(query ?? '').trim();
        if (!target) throw new Error('查询不能为空');
        const args = { query: target };
        const limit = toLimit((options || {}).recallLimit);
        if (limit) args.limit = limit;
        const { data, text } = await invoke(ctx, SOURCE_SEARCH, args);
        const results = normalizeSearch(data, text, limit);
        return { ok: true, latencyMs: Date.now() - startedAt, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - startedAt,
          error: { kind: 'api', message: searchErrorMessage(error) }
        };
      }
    }
  }
};
