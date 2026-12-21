const ADAPTER_ID = 'startups-espa-olas-press-desk-3c58e586';
const TOOL_MEDIOS = 'ver_medios';
const TOOL_BUSCAR = 'buscar_notas';

const AGENCY_KEYS = {
  name: ['nombre', 'name', 'medio', 'publicacion', 'publication', 'titulo'],
  address: ['direccion', 'dirección', 'address', 'url', 'web', 'website', 'sitio', 'sitio_web'],
  topics: ['temas', 'topicos', 'topics', 'temática', 'tematica'],
  accepts: ['acepta', 'aceptan', 'que_acepta', 'queAcepta', 'accepts'],
  criteria: ['criterios', 'criterios_url', 'criteriosUrl', 'criteria', 'criteria_url', 'criteriaUrl', 'enlace_criterios']
};

const RELEASE_KEYS = {
  url: ['url', 'enlace', 'link', 'href', 'direccion', 'dirección'],
  title: ['titulo', 'título', 'title', 'titular', 'headline'],
  publication: ['medio', 'publicacion', 'publicación', 'publication', 'medio_publicacion', 'publicado_en'],
  date: ['fecha', 'date', 'fecha_publicacion', 'fechaPublicacion', 'published_at', 'publishedAt'],
  labelling: ['etiqueta', 'etiquetado', 'labelling', 'labeling', 'label', 'tipo', 'marcado']
};

const AGENCY_ARRAY_KEYS = ['medios', 'publicaciones', 'resultados', 'results', 'items', 'data'];
const RELEASE_ARRAY_KEYS = ['notas', 'resultados', 'results', 'items', 'noticias', 'data'];

function makeError(message, code) {
  const err = new Error(message);
  if (code) err.code = code;
  return err;
}

function invalidRef(message) {
  return makeError(message || '地址格式无效', 'OBJECT_INVALID_REF');
}

function notFound(message) {
  return makeError(message || '未找到对象', 'OBJECT_NOT_FOUND');
}

function oneLine(value) {
  return String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
}

function text(value) {
  if (value == null) return '';
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.map(text).filter(Boolean).join(' ');
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

function pick(obj, keys) {
  for (const key of keys) {
    const value = obj[key];
    if (value != null && value !== '') return value;
  }
  return null;
}

function nullable(value) {
  return value ? value : null;
}

function firstNonEmpty(values) {
  for (const value of values) {
    if (value) return value;
  }
  return null;
}

function slug(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function hostOf(value) {
  if (typeof value !== 'string') return '';
  let candidate = value.trim();
  if (!candidate) return '';
  try {
    if (!/^https?:\/\//i.test(candidate)) {
      if (!/^(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:[/:?#].*)?$/i.test(candidate)) return '';
      candidate = `https://${candidate}`;
    }
    return new URL(candidate).hostname.replace(/^www\./i, '').toLowerCase();
  } catch {
    return '';
  }
}

function decodeRef(value) {
  const candidate = String(value || '').trim();
  if (/^https?%3a%2f%2f/i.test(candidate)) {
    try {
      return decodeURIComponent(candidate);
    } catch {
      return candidate;
    }
  }
  return candidate;
}

function arrayFrom(payload, keys) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') return null;
  for (const key of keys) {
    if (Array.isArray(payload[key])) return payload[key];
  }
  for (const value of Object.values(payload)) {
    if (Array.isArray(value)) return value;
  }
  return null;
}

function parsePayload(response) {
  if (response && response.structuredContent != null) return response.structuredContent;
  const block = Array.isArray(response && response.content)
    ? response.content.find((item) => item && item.type === 'text' && typeof item.text === 'string')
    : null;
  if (!block) return null;
  const raw = block.text.trim();
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return { text: raw };
  }
}

function upstreamError(response) {
  const block = Array.isArray(response && response.content)
    ? response.content.find((item) => item && item.type === 'text' && typeof item.text === 'string')
    : null;
  return oneLine(block && block.text) || '上游 MCP 工具返回错误';
}

async function callUpstream(tool, args, ctx) {
  const response = await ctx.mcp.call(tool, args);
  if (!response || response.isError) throw makeError(upstreamError(response));
  const payload = parsePayload(response);
  if (payload == null) throw makeError('上游返回空响应');
  return payload;
}

function normalizeAgency(raw) {
  const name = text(pick(raw, AGENCY_KEYS.name));
  const address = text(pick(raw, AGENCY_KEYS.address));
  const criteria = text(pick(raw, AGENCY_KEYS.criteria));
  const addressHost = hostOf(address);
  const criteriaHost = hostOf(criteria);
  const id = firstNonEmpty([addressHost, criteriaHost, slug(name), 'agency']);
  return {
    ...raw,
    id,
    name,
    address: nullable(address),
    url: firstNonEmpty([addressHost ? address : null, criteriaHost ? criteria : null]),
    topics: pick(raw, AGENCY_KEYS.topics),
    accepts: pick(raw, AGENCY_KEYS.accepts),
    criteriaUrl: nullable(criteria)
  };
}

function normalizeRelease(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const url = text(pick(raw, RELEASE_KEYS.url));
  if (!hostOf(url)) return null;
  return {
    ...raw,
    id: url,
    url,
    title: text(pick(raw, RELEASE_KEYS.title)),
    publication: text(pick(raw, RELEASE_KEYS.publication)),
    date: text(pick(raw, RELEASE_KEYS.date)),
    labelling: text(pick(raw, RELEASE_KEYS.labelling))
  };
}

async function fetchMedios(ctx) {
  const payload = await callUpstream(TOOL_MEDIOS, {}, ctx);
  const items = arrayFrom(payload, AGENCY_ARRAY_KEYS);
  if (!items) throw makeError('上游媒体列表响应格式无法识别');
  return items.filter((item) => item && typeof item === 'object').map(normalizeAgency);
}

function attemptsFor(query) {
  const host = hostOf(query);
  if (host) return [{ dominio: host }, { empresa: host }, { empresa: query }];
  return [{ empresa: query }, { dominio: query }];
}

async function fetchNotas(query, ctx) {
  const keyword = String(query || '').trim();
  if (!keyword) return [];
  let sawEmpty = false;
  let lastError = null;
  for (const args of attemptsFor(keyword)) {
    try {
      const payload = await callUpstream(TOOL_BUSCAR, args, ctx);
      const rawItems = arrayFrom(payload, RELEASE_ARRAY_KEYS);
      if (!rawItems) throw makeError('上游新闻稿列表响应格式无法识别');
      const items = rawItems.map(normalizeRelease).filter(Boolean);
      if (items.length) return items;
      sawEmpty = true;
    } catch (err) {
      lastError = err;
    }
  }
  if (sawEmpty) return [];
  throw lastError || makeError('新闻稿查询失败');
}

function canonicalUrl(value) {
  const raw = String(value || '').trim();
  try {
    const url = new URL(raw);
    url.hash = '';
    return url.toString().replace(/\/$/, '');
  } catch {
    return raw.replace(/\/$/, '');
  }
}

function findReleaseByUrl(items, url) {
  const target = canonicalUrl(url);
  for (const item of items) {
    if (canonicalUrl(item.url) === target) return item;
  }
  return null;
}

function valueMatches(value, key) {
  const candidate = String(value || '').trim().toLowerCase();
  if (!candidate) return false;
  const host = hostOf(candidate);
  return candidate === key
    || slug(candidate) === key
    || (host !== '' && (host === key || host.split('.')[0] === key));
}

async function resolveAgency(rawKey, ctx) {
  const key = decodeRef(rawKey).toLowerCase();
  if (!key) throw invalidRef('媒体地址缺少标识');
  const agencies = await fetchMedios(ctx);
  const found = agencies.find((agency) => valueMatches(agency.id, key)
    || valueMatches(agency.name, key)
    || valueMatches(agency.address, key)
    || valueMatches(agency.url, key)
    || valueMatches(agency.criteriaUrl, key)
    || valueMatches(`${slug(agency.name)}.es`, key));
  if (!found) throw notFound('未找到该媒体或发布渠道');
  return { type: 'agency', data: found };
}

function parseReleaseRef(raw) {
  const value = decodeRef(raw);
  const separator = value.indexOf('|');
  if (separator < 0) return { query: hostOf(value), url: value };
  const rawQuery = value.slice(0, separator);
  let query = rawQuery;
  try {
    query = decodeURIComponent(rawQuery);
  } catch {
    query = rawQuery;
  }
  return { query, url: value.slice(separator + 1) };
}

async function resolveRelease(rawRef, ctx) {
  const { query, url } = parseReleaseRef(rawRef);
  const urlHost = hostOf(url);
  if (!query || !urlHost) {
    throw invalidRef('新闻稿地址需要包含查询词和已发布的 HTTP(S) URL');
  }
  let found = findReleaseByUrl(await fetchNotas(query, ctx), url);
  if (!found && hostOf(query) !== urlHost) {
    try {
      found = findReleaseByUrl(await fetchNotas(urlHost, ctx), url);
    } catch {
      found = null;
    }
  }
  if (!found) throw notFound('未找到该已发布新闻稿');
  return { type: 'release', data: found };
}

export async function resolve(address, options, ctx) {
  if (typeof address !== 'string') throw invalidRef();
  const separator = address.indexOf('=');
  if (separator < 1) throw invalidRef();
  const type = address.slice(0, separator);
  const key = address.slice(separator + 1);
  if (type === 'agency') return resolveAgency(key, ctx);
  if (type === 'release') return resolveRelease(key, ctx);
  throw invalidRef('未知对象类型');
}

function buildReleaseRef(query, url) {
  const encodedQuery = encodeURIComponent(String(query || '').trim());
  return `${ADAPTER_ID}@release=${encodedQuery}|${url}`;
}

function toSearchResult(item, query) {
  if (!item || !item.url) return null;
  const parts = [item.title, item.publication, item.date, item.labelling]
    .map(oneLine)
    .filter(Boolean);
  return {
    ref: buildReleaseRef(query, item.url),
    text: parts.length ? parts.join(' · ') : item.url
  };
}

function limitItems(items, limit) {
  const count = Number(limit);
  if (!Number.isFinite(count) || count <= 0) return items;
  return items.slice(0, Math.floor(count));
}

function cleanMessage(err) {
  const message = err && err.message ? err.message : String(err || '');
  return oneLine(message) || '上游查询失败';
}

export const engine = {
  id: 'gateway.search:startups-espa-olas-press-desk-3c58e586',
  group: 'gateway.search',
  name: 'startups-espanolas-press',
  displayName: 'Startups Españolas 已发布新闻稿',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: ['Startups Españolas', 'startups-espanolas.es']
  }],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const items = await fetchNotas(query, ctx);
        const limited = limitItems(items, options && options.recallLimit);
        const results = limited.map((item) => toSearchResult(item, query)).filter(Boolean);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (err) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: cleanMessage(err) }
        };
      }
    }
  }
};
