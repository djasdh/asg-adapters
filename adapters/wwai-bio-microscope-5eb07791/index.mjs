const ADAPTER_ID = 'wwai-bio-microscope-5eb07791';
const PREFIX = `${ADAPTER_ID}@`;
const SEARCH_TOOL = 'search_microscope_slides';
const INSPECT_TOOL = 'inspect_microscope_slide';
const GUIDE_TOOL = 'get_biology_observation_guide';

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function invalidAddress(address) {
  return fail(`无法识别的地址: ${address}`, 'OBJECT_INVALID_REF');
}

function clean(value) {
  if (value === undefined || value === null) return '';
  return String(value).replace(/\s+/g, ' ').trim();
}

function field(object, keys) {
  if (!object || typeof object !== 'object') return '';
  for (const key of keys) {
    const value = object[key];
    if (value != null && value !== '') return value;
  }
  return '';
}

function joinValue(value) {
  if (Array.isArray(value)) return value.map(clean).filter(Boolean).join(', ');
  return clean(value);
}

function oneLine(parts) {
  return parts.map(clean).filter(Boolean).join(' · ');
}

function parseAddress(address, type) {
  const prefix = `${type}=`;
  if (typeof address !== 'string' || !address.startsWith(prefix)) {
    throw invalidAddress(address);
  }
  const raw = address.slice(prefix.length);
  if (!raw) throw invalidAddress(address);
  try {
    return decodeURIComponent(raw);
  } catch {
    throw invalidAddress(address);
  }
}

function resultText(result) {
  const content = result && Array.isArray(result.content) ? result.content : [];
  return content
    .map((part) => clean(part && part.text))
    .filter(Boolean)
    .join(' ');
}

function parseText(text) {
  if (!text) throw fail('上游未返回可解析数据', 'OBJECT_UPSTREAM_ERROR');
  try {
    return JSON.parse(text);
  } catch {
    throw fail('上游返回的数据不是 JSON', 'OBJECT_UPSTREAM_ERROR');
  }
}

function decodePayload(result) {
  if (result && result.isError) {
    const detail = resultText(result);
    const message = detail ? `上游读取失败: ${detail}` : '上游读取失败';
    throw fail(message, 'OBJECT_UPSTREAM_ERROR');
  }
  const structured = result ? result.structuredContent : undefined;
  if (structured !== undefined && structured !== null) return structured;
  return parseText(resultText(result));
}

function findArray(payload) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') return [];
  for (const key of ['slides', 'results', 'items', 'matches', 'data', 'result']) {
    if (Array.isArray(payload[key])) return payload[key];
  }
  return [];
}

function pickPayload(payload, keys) {
  if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
    for (const key of keys) {
      if (payload[key] !== undefined && payload[key] !== null) return payload[key];
    }
  }
  return payload;
}

function slugFromUrl(url) {
  const value = clean(url);
  if (!value) return '';
  const path = value.split(/[?#]/)[0].replace(/\/+$/, '');
  return path.split('/').filter(Boolean).pop() || '';
}

function slideId(item) {
  if (!item || typeof item !== 'object') return '';
  const direct = clean(field(item, ['slug', 'slide_id', 'slideId', 'id']));
  return direct || slugFromUrl(field(item, ['url', 'page_url', 'link']));
}

function slideText(item) {
  return oneLine([
    clean(field(item, ['title', 'name', 'common_name'])),
    clean(field(item, ['scientific_name', 'scientificName'])),
    joinValue(field(item, ['ngss_codes', 'ngss'])),
    joinValue(field(item, ['magnifications', 'magnification'])),
    clean(field(item, ['category'])),
    clean(field(item, ['description', 'summary'])),
    clean(field(item, ['url', 'page_url']))
  ]);
}

function toSlideRecord(item) {
  const id = slideId(item);
  if (!id) return null;
  return {
    ref: `${PREFIX}slide=${encodeURIComponent(id)}`,
    text: slideText(item) || `显微切片 ${id}`
  };
}

function recordsFrom(items) {
  return items.map(toSlideRecord).filter(Boolean);
}

function take(list, limit) {
  if (!Number.isInteger(limit) || limit <= 0) return list;
  return list.slice(0, limit);
}

async function searchSlides(query, ctx, signal) {
  const result = await ctx.mcp.call(SEARCH_TOOL, { query }, { signal });
  return findArray(decodePayload(result));
}

async function resolveSlide(address, ctx, signal) {
  const id = parseAddress(address, 'slide');
  const result = await ctx.mcp.call(INSPECT_TOOL, { slide_id: id }, { signal });
  const raw = decodePayload(result);
  const data = pickPayload(raw, ['slide', 'specimen', 'data', 'result']);
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw fail('上游切片数据格式无效', 'OBJECT_UPSTREAM_ERROR');
  }
  const linkId = slideId(data) || id;
  return {
    type: 'slide',
    data,
    links: {
      observation: {
        ref: `${PREFIX}observation=${encodeURIComponent(linkId)}`,
        text: '该切片的观察指南'
      }
    }
  };
}

async function resolveObservation(address, ctx, signal) {
  const id = parseAddress(address, 'observation');
  const result = await ctx.mcp.call(GUIDE_TOOL, { slide_id: id }, { signal });
  const raw = decodePayload(result);
  const data = pickPayload(raw, ['guide', 'observation', 'data', 'result']);
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw fail('上游观察指南数据格式无效', 'OBJECT_UPSTREAM_ERROR');
  }
  const linkId = slideId(data) || id;
  return {
    type: 'observation',
    data,
    links: {
      slide: {
        ref: `${PREFIX}slide=${encodeURIComponent(linkId)}`,
        text: '对应的显微切片'
      }
    }
  };
}

async function resolveSlides(address, ctx, signal) {
  const query = parseAddress(address, 'slides');
  const items = await searchSlides(query, ctx, signal);
  return { type: 'slides', data: { query, items: recordsFrom(items) } };
}

export async function resolve(address, options, ctx) {
  const signal = options && options.signal;
  if (typeof address !== 'string') throw invalidAddress(address);
  if (address.startsWith('slide=')) return resolveSlide(address, ctx, signal);
  if (address.startsWith('observation=')) return resolveObservation(address, ctx, signal);
  if (address.startsWith('slides=')) return resolveSlides(address, ctx, signal);
  throw invalidAddress(address);
}

async function runSearch(query, options, ctx) {
  const started = Date.now();
  try {
    const q = clean(query);
    if (!q) {
      return {
        ok: false,
        latencyMs: Date.now() - started,
        error: { kind: 'invalid', message: '查询词不能为空' }
      };
    }
    const items = await searchSlides(q, ctx, options && options.signal);
    const results = take(recordsFrom(items), options && options.recallLimit);
    return { ok: true, latencyMs: Date.now() - started, results };
  } catch (error) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      error: {
        kind: 'api',
        message: clean(error && error.message) || '检索失败'
      }
    };
  }
}

export const engine = {
  id: 'gateway.search:wwai-bio-microscope-5eb07791',
  group: 'gateway.search',
  name: 'wwai-bio-microscope',
  displayName: 'Wwai Bio Microscope 切片检索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['onion epidermis', 'MS-LS1-2', 'Euglena gracilis']
    }
  ],
  runtime: {
    kind: 'search',
    search(query, options, ctx) {
      return runSearch(query, options, ctx);
    }
  }
};
