const ADAPTER = 'pondlog-inaturalist-eba24cb5';
const PAGE_SIZE = 20;

const SINGLE_RE = /^(observation|species|place)=([1-9]\d*)$/;
const LIST_RE = /^observations=(taxon|place)=([1-9]\d*)(?:&page=([1-9]\d*))?$/;

const SOURCES = {
  getObservation: 'pondlog_inat_get_observation',
  getTaxon: 'pondlog_inat_get_taxon',
  getPlace: 'pondlog_inat_get_place',
  searchObservations: 'pondlog_inat_search_observations',
  searchTaxa: 'pondlog_inat_search_taxa',
  searchPlaces: 'pondlog_inat_search_places'
};

const SINGLE_SPECS = {
  observation: {
    source: SOURCES.getObservation,
    keys: ['observation', 'result', 'item'],
    label: '观察记录',
    links: observationLinks
  },
  species: {
    source: SOURCES.getTaxon,
    keys: ['taxon', 'result', 'item'],
    label: '分类单元',
    links: speciesLinks
  },
  place: {
    source: SOURCES.getPlace,
    keys: ['place', 'result', 'item'],
    label: '地点',
    links: placeLinks
  }
};

const SEARCH_GROUPS = [
  {source: SOURCES.searchTaxa, keys: ['taxa', 'results'], label: '物种搜索', map: taxonResult},
  {source: SOURCES.searchPlaces, keys: ['places', 'results'], label: '地点搜索', map: placeResult},
  {source: SOURCES.searchObservations, keys: ['observations', 'results'], label: '观察搜索', map: observationResult}
];

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function sanitize(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function safeId(value) {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function nonNegInt(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isSafeInteger(number) && number >= 0 ? number : null;
}

function objectOrNull(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
}

function refOf(type, id) {
  return `${ADAPTER}@${type}=${id}`;
}

function firstText(result) {
  const item = Array.isArray(result?.content)
    ? result.content.find((part) => part && part.type === 'text' && typeof part.text === 'string')
    : null;
  return item ? item.text : '';
}

function upstreamError(result, label) {
  const detail = sanitize(firstText(result) || result?.error || '未知错误').slice(0, 300);
  let code = 'UPSTREAM_ERROR';
  if (/not\s*found|404|no such|not exist|不存在/i.test(detail)) code = 'OBJECT_NOT_FOUND';
  else if (/auth|unauthor|401|403|api[\s_-]*key|token/i.test(detail)) code = 'OBJECT_AUTH_REQUIRED';
  return fail(`${label}失败：${detail}`, code);
}

function parsePayload(result, label) {
  if (result?.isError) throw upstreamError(result, label);
  let payload = result?.structuredContent;
  const empty = payload === undefined || payload === null ||
    (objectOrNull(payload) !== null && Object.keys(payload).length === 0);
  if (empty) {
    const text = firstText(result);
    if (!text.trim()) throw fail(`${label}未返回数据`, 'UPSTREAM_INVALID_RESPONSE');
    try {
      payload = JSON.parse(text);
    } catch {
      throw fail(`${label}返回了非 JSON 内容`, 'UPSTREAM_INVALID_RESPONSE');
    }
  }
  return payload;
}

async function callTool(ctx, source, args, signal, label) {
  let result;
  try {
    result = signal
      ? await ctx.mcp.call(source, args, {signal})
      : await ctx.mcp.call(source, args);
  } catch (error) {
    throw fail(`${label}调用异常：${sanitize(error?.message || error)}`, 'UPSTREAM_ERROR');
  }
  return parsePayload(result, label);
}

function unwrap(payload, keys) {
  let node = payload;
  for (let depth = 0; depth < 2; depth++) {
    const object = objectOrNull(node);
    if (!object) return node;
    const key = [...keys, 'data', 'result'].find((name) => objectOrNull(object[name]));
    if (!key) return object;
    node = object[key];
  }
  return node;
}

function pickList(payload, keys) {
  const nodes = [payload, objectOrNull(payload?.data), objectOrNull(payload?.result)];
  for (const node of nodes) {
    if (Array.isArray(node)) return node;
    if (!objectOrNull(node)) continue;
    const key = [...keys, 'results', 'items', 'records'].find((name) => Array.isArray(node[name]));
    if (key) return node[key];
  }
  return [];
}

function totalFrom(payload) {
  const nodes = [payload, objectOrNull(payload)?.data];
  for (const node of nodes) {
    if (!objectOrNull(node)) continue;
    for (const key of ['total_results', 'totalResults', 'total']) {
      const total = nonNegInt(node[key]);
      if (total !== null) return total;
    }
  }
  return null;
}

function normalizeRecord(payload, keys, expectedId, label) {
  const object = unwrap(payload, keys);
  const id = safeId(object?.id);
  if (!objectOrNull(object) || id === null) {
    throw fail(`${label}响应缺少有效对象`, 'UPSTREAM_INVALID_RESPONSE');
  }
  if (id !== expectedId) {
    throw fail(`${label}返回的 ID 与请求不一致`, 'UPSTREAM_INVALID_RESPONSE');
  }
  return {...object, id};
}

function observationText(observation) {
  const taxonName = observation?.taxon?.preferred_common_name ||
    observation?.taxon?.name || observation?.species_guess || '未鉴定';
  let where = observation?.place_guess;
  if (!where && observation?.latitude !== undefined && observation?.longitude !== undefined) {
    where = `${observation.latitude},${observation.longitude}`;
  }
  const createdAt = typeof observation?.created_at === 'string'
    ? observation.created_at.slice(0, 10)
    : '';
  const when = observation?.observed_on || createdAt;
  return sanitize(`${taxonName}｜${where || '位置未知'}｜${when || '时间未知'}`);
}

function observationLinks(observation) {
  const links = {};
  const taxonId = safeId(observation?.taxon?.id);
  if (taxonId !== null) {
    const name = sanitize(observation.taxon.preferred_common_name || observation.taxon.name);
    links.species = {
      ref: refOf('species', taxonId),
      text: name ? `物种：${name}` : '关联物种'
    };
  }
  const placeId = safeId(observation?.place_id);
  if (placeId !== null) {
    links.place = {ref: refOf('place', placeId), text: `关联地点 #${placeId}`};
  }
  return links;
}

function speciesLinks(taxon) {
  const links = {};
  const parentId = safeId(taxon?.parent_id);
  if (parentId !== null) {
    links.parent = {ref: refOf('species', parentId), text: '上级分类单元'};
  }
  links.observations = {
    ref: `${ADAPTER}@observations=taxon=${taxon.id}`,
    text: '该分类单元的最新观察'
  };
  return links;
}

function placeLinks(place) {
  return {
    observations: {
      ref: `${ADAPTER}@observations=place=${place.id}`,
      text: '该地点的最新观察'
    }
  };
}

export async function resolve(address, {signal} = {}, ctx) {
  if (typeof address !== 'string') {
    throw fail('地址必须是字符串', 'OBJECT_INVALID_REF');
  }
  const listMatch = LIST_RE.exec(address);
  if (listMatch) return resolveList(listMatch, ctx, signal);

  const match = SINGLE_RE.exec(address);
  if (!match) throw fail('未知地址', 'OBJECT_INVALID_REF');

  const spec = SINGLE_SPECS[match[1]];
  const id = Number(match[2]);
  const payload = await callTool(ctx, spec.source, {id}, signal, spec.label);
  const data = normalizeRecord(payload, spec.keys, id, spec.label);
  return {type: match[1], data, links: spec.links(data)};
}

async function resolveList(match, ctx, signal) {
  const kind = match[1];
  const id = Number(match[2]);
  const page = match[3] ? Number(match[3]) : 1;
  const label = '观察列表';
  const args = {page, per_page: PAGE_SIZE, perPage: PAGE_SIZE};
  if (kind === 'taxon') {
    args.taxon_id = id;
    args.taxonId = id;
  } else {
    args.place_id = id;
    args.placeId = id;
  }
  const payload = await callTool(ctx, SOURCES.searchObservations, args, signal, label);
  const rows = pickList(payload, ['observations', 'results']).slice(0, PAGE_SIZE);
  const items = rows.map(observationItem).filter(Boolean);
  const total = totalFrom(payload);
  const filter = kind === 'taxon' ? {taxon_id: id} : {place_id: id};
  return {
    type: 'observation_list',
    data: {items, total, page, page_size: PAGE_SIZE, filter},
    links: listLinks(kind, id, page, rows.length, total)
  };
}

function observationItem(observation) {
  const id = safeId(observation?.id);
  if (id === null) return null;
  return {ref: refOf('observation', id), text: observationText(observation)};
}

function listLinks(kind, id, page, rowCount, total) {
  const links = {};
  const refFor = (target) => `${ADAPTER}@observations=${kind}=${id}&page=${target}`;
  if (page > 1) links.prev = {ref: refFor(page - 1), text: '上一页'};
  const hasNext = rowCount > 0 &&
    (total === null ? rowCount >= PAGE_SIZE : page * PAGE_SIZE < total);
  if (hasNext) links.next = {ref: refFor(page + 1), text: '下一页'};
  return links;
}

function taxonResult(taxon) {
  const id = safeId(taxon?.id);
  if (id === null) return null;
  const common = sanitize(taxon.preferred_common_name || taxon.english_common_name);
  const scientific = sanitize(taxon.name);
  const label = [common, scientific && `(${scientific})`].filter(Boolean).join(' ') || `#${id}`;
  return {ref: refOf('species', id), text: sanitize(`物种 ${label}`)};
}

function placeResult(place) {
  const id = safeId(place?.id);
  if (id === null) return null;
  const name = sanitize(place.display_name || place.name) || `#${id}`;
  return {ref: refOf('place', id), text: sanitize(`地点 ${name}`)};
}

function observationResult(observation) {
  const id = safeId(observation?.id);
  if (id === null) return null;
  return {ref: refOf('observation', id), text: sanitize(`观察 ${observationText(observation)}`)};
}

function queryArgs(query, limit) {
  return {
    q: query,
    query,
    per_page: limit,
    perPage: limit,
    limit,
    page: 1
  };
}

async function searchGroup(query, limit, group, signal, ctx) {
  const payload = await callTool(ctx, group.source, queryArgs(query, limit), signal, group.label);
  return pickList(payload, group.keys).slice(0, limit).map(group.map).filter(Boolean);
}

function searchFailure(started, message) {
  return {
    ok: false,
    latencyMs: Date.now() - started,
    error: {kind: 'api', message: sanitize(message) || '上游搜索失败'}
  };
}

export const engine = {
  id: 'gateway.search:pondlog-inaturalist-eba24cb5',
  group: 'gateway.search',
  name: 'pondlog-inaturalist-eba24cb5',
  displayName: 'Pondlog iNaturalist 自然观察',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: ['California poppy', 'Port Angeles bald eagle', 'Aves']
  }],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      const text = typeof query === 'string' ? query.trim() : '';
      if (!text) return searchFailure(started, '查询不能为空');
      const rawLimit = Math.floor(Number(options?.recallLimit));
      const limit = Math.min(25, Math.max(1, Number.isFinite(rawLimit) && rawLimit > 0 ? rawLimit : 10));
      const settled = await Promise.allSettled(
        SEARCH_GROUPS.map((group) => searchGroup(text, limit, group, options?.signal, ctx))
      );
      const fulfilled = settled.filter((item) => item.status === 'fulfilled');
      if (fulfilled.length === 0) {
        return searchFailure(started, settled[0]?.reason?.message || '上游搜索失败');
      }
      const results = fulfilled.flatMap((item) => item.value).slice(0, limit);
      return {ok: true, latencyMs: Date.now() - started, results};
    }
  }
};
