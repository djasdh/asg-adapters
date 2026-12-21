const ADAPTER = 'scrapemapsapi-ef4c1408';
const SORTS = new Set(['relevant', 'newest', 'highest', 'lowest']);
const AUTH_CODES = new Set(['missing_api_key', 'invalid_api_key']);
const REF_CODES = new Set(['invalid_place_id', 'invalid_cursor', 'invalid_location', 'validation_error']);
const STATUS_RE = /^(TEMPORARILY CLOSED|PERMANENTLY CLOSED|CLOSED)$/;
const MAP_KEYS = ['query', 'language', 'region', 'lat', 'lng', 'radius_km', 'limit', 'cursor'];
const REVIEW_PAGE_KEYS = ['place', 'sort', 'language', 'original', 'limit', 'cursor'];
const REVIEW_KEYS = [...REVIEW_PAGE_KEYS, 'index'];
const MAP_ARGS = {
  language: 'language',
  region: 'region',
  lat: 'lat',
  lng: 'lng',
  radius_km: 'radius_km',
  cursor: 'cursor'
};

function fail(message, code = 'OBJECT_UPSTREAM') {
  return Object.assign(new Error(message), { code });
}

function invalid(message = '对象地址格式无效') {
  return fail(message, 'OBJECT_INVALID_REF');
}

function notFound(message = '对象不存在') {
  return fail(message, 'OBJECT_NOT_FOUND');
}

function full(address) {
  return `${ADAPTER}@${address}`;
}

function isPresent(value) {
  return value !== undefined && value !== null && value !== '' && value !== '-' && value !== 'None';
}

function decodePart(value, label) {
  try {
    return decodeURIComponent(value);
  } catch {
    throw invalid(`${label || '字段'} 编码无效`);
  }
}

function parseFields(body) {
  const out = {};
  if (!body) return out;
  for (const part of body.split(';')) {
    if (!part) continue;
    const cut = part.indexOf('=');
    if (cut <= 0) throw invalid();
    const key = part.slice(0, cut);
    if (!/^[a-z_]+$/.test(key) || Object.hasOwn(out, key)) throw invalid(`字段 ${key} 无效或重复`);
    out[key] = decodePart(part.slice(cut + 1), key);
  }
  return out;
}

function encodeFields(fields) {
  return Object.entries(fields)
    .filter(([, value]) => isPresent(value))
    .map(([key, value]) => `${key}=${encodeURIComponent(String(value))}`)
    .join(';');
}

function checkKeys(fields, allowed) {
  for (const key of Object.keys(fields)) {
    if (!allowed.includes(key)) throw invalid(`不支持的字段 ${key}`);
  }
}

function parseLimit(value, min, max, fallback) {
  if (!isPresent(value)) return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) throw invalid(`limit 必须在 ${min}-${max} 之间`);
  return n;
}

function optNumber(value, label) {
  if (!isPresent(value)) return undefined;
  const n = Number(value);
  if (!Number.isFinite(n)) throw invalid(`${label} 不是有效数字`);
  return n;
}

function extractText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  const item = content.find(entry => entry?.type === 'text' && typeof entry.text === 'string');
  return item ? item.text : '';
}

function upstreamError(text) {
  const matched = /\(error: ([a-z_]+)\)/.exec(text);
  const code = matched ? matched[1] : '';
  if (AUTH_CODES.has(code)) return fail(text, 'OBJECT_AUTH_REQUIRED');
  if (code === 'place_not_found') return fail(text, 'OBJECT_NOT_FOUND');
  if (REF_CODES.has(code)) return fail(text, 'OBJECT_INVALID_REF');
  return fail(text || '上游工具调用失败', 'OBJECT_UPSTREAM');
}

async function callText(ctx, tool, args, signal) {
  const result = await ctx.mcp.call(tool, args, { signal });
  const text = extractText(result);
  if (result?.isError) throw upstreamError(text);
  if (!text) throw fail('上游未返回文本结果');
  return text;
}

function stripCredits(line) {
  return line.replace(/\s*\[(?:credits used|remaining):[^\]]*\]\s*$/, '').trim();
}

function cleanId(value) {
  if (!isPresent(value)) return undefined;
  return value;
}

function parseRating(text) {
  const matched = /^(\d+(?:\.\d+)?)★(?:\s*\(([\d,]+) reviews?\))?/.exec(text);
  if (!matched) return { rating: null, review_count: null };
  return {
    rating: Number(matched[1]),
    review_count: matched[2] ? Number(matched[2].replace(/,/g, '')) : null
  };
}

function parseLocation(value) {
  const matched = /^(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)(?:\s+\|\s+plus code\s+(.+))?$/.exec(value);
  if (!matched) return { location: value };
  const parsed = { location: { lat: Number(matched[1]), lng: Number(matched[2]) } };
  if (matched[3]) parsed.plus_code = matched[3].trim();
  return parsed;
}

function parseIds(value) {
  const matched = /place_id\s+(\S+)\s+\|\s+cid\s+(\S+)\s+\|\s+feature_id\s+(\S+)/.exec(value);
  if (!matched) return {};
  return {
    place_id: cleanId(matched[1]),
    cid: cleanId(matched[2]),
    feature_id: cleanId(matched[3])
  };
}

function setGoogleMaps(data, value) {
  data.ids = Object.assign(data.ids ?? {}, { google_maps_url: value });
}

const SIMPLE_PLACE_SETTERS = Object.fromEntries([
  ['Local name', 'local_name'],
  ['Status', 'status'],
  ['Address', 'address'],
  ['Phone', 'phone'],
  ['Website', 'website'],
  ['Timezone', 'timezone'],
  ['Description', 'description']
].map(([label, key]) => [label, (data, value) => { data[key] = value; }]));

const PLACE_SETTERS = {
  ...SIMPLE_PLACE_SETTERS,
  Rating: (data, value) => { Object.assign(data, parseRating(value)); },
  Categories: (data, value) => { data.categories = value.split(', ').filter(Boolean); },
  Location: (data, value) => { Object.assign(data, parseLocation(value)); },
  Booking: (data, value) => { data.booking_links = value.split(', ').filter(Boolean); },
  Photos: (data, value) => { data.photos = value.split(/\s+/).filter(Boolean); },
  IDs: (data, value) => { data.ids = parseIds(value); },
  'Google Maps': setGoogleMaps
};

function collectFeatures(lines, start) {
  const features = {};
  let i = start;
  for (; i < lines.length; i++) {
    const matched = /^- (.+?): (.*)$/.exec(lines[i].trim());
    if (!matched) break;
    features[matched[1]] = matched[2].replace(/\s+\(\+\d+\)$/, '').split(', ').filter(Boolean);
  }
  return [features, i - 1];
}

function parsePlace(text) {
  const lines = text.split('\n');
  const data = { name: stripCredits(lines[0] || '') };
  if (!data.name) throw fail('上游地点详情缺少名称');
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].trimEnd();
    if (line === 'Features:') {
      [data.features, i] = collectFeatures(lines, i + 1);
      continue;
    }
    if (line.startsWith('Hours')) {
      data.opening_hours = line;
      continue;
    }
    const cut = line.indexOf(': ');
    if (cut < 0) continue;
    const label = line.slice(0, cut).replace(/^Photos \(\d+\)$/, 'Photos');
    const setter = PLACE_SETTERS[label];
    if (setter) setter(data, line.slice(cut + 2).trim());
  }
  return data;
}

function pickExtra(extras, prefix) {
  for (const extra of extras) {
    if (extra.startsWith(prefix)) return extra.slice(prefix.length);
  }
  return undefined;
}

function splitSearchHead(parts) {
  const last = parts[parts.length - 1];
  const status = STATUS_RE.test(last) ? last : undefined;
  const end = status ? parts.length - 1 : parts.length;
  return {
    name: parts[0] || '',
    ratingText: parts[1] || '',
    categories: parts.slice(2, end).filter(Boolean),
    status
  };
}

function searchItemText(head, address) {
  return [head.name, head.ratingText, head.categories.join(', '), head.status, address]
    .filter(Boolean)
    .join(' | ')
    .replace(/\s+/g, ' ');
}

function parseSearchBlock(block) {
  const matched = /^\d+\.\s+(.*)$/.exec(block[0]);
  if (!matched) throw fail('无法解析搜索结果');
  const head = splitSearchHead(matched[1].split(' | '));
  let address = '';
  let ref = '';
  let phone;
  let website;
  for (const raw of block.slice(1)) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('ref: ')) {
      const extras = line.slice(5).split(' | ');
      ref = extras[0];
      phone = pickExtra(extras, 'phone: ');
      website = pickExtra(extras, 'web: ');
    } else {
      address = line;
    }
  }
  if (!ref) throw fail('搜索结果缺少地点引用');
  return {
    ref: full(`place=${encodeURIComponent(ref)}`),
    text: searchItemText(head, address),
    phone,
    website
  };
}

function finishSearchBlock(block) {
  return block.some(line => /^\d+\.\s/.test(line)) ? [parseSearchBlock(block)] : [];
}

function extractCursor(line) {
  const matched = /cursor="([^"]+)"/.exec(line);
  if (!matched) throw fail('上游分页信息缺少游标');
  return matched[1];
}

function parseSearch(text) {
  const lines = text.split('\n');
  if ((lines[0] || '').startsWith('No places found')) return { items: [] };
  const items = [];
  let block = [];
  let nextCursor;
  for (const line of lines.slice(1)) {
    if (/^\d+\.\s/.test(line)) {
      items.push(...finishSearchBlock(block));
      block = [line];
      continue;
    }
    if (line.trim().startsWith('More results:')) {
      nextCursor = extractCursor(line);
      continue;
    }
    block.push(line);
  }
  items.push(...finishSearchBlock(block));
  return { items, nextCursor };
}

function parseReviewLine(line) {
  const matched = /^- (no rating|[1-5]★) \| (.*?)(?: \(translated from ([^)]+)\))?: (.*)$/.exec(line);
  if (!matched) throw fail('无法解析评论行');
  return {
    rating: matched[1] === 'no rating' ? null : Number(matched[1][0]),
    date: matched[2],
    ...(matched[3] ? { translated_from: matched[3] } : {}),
    text: matched[4]
  };
}

function parseReviewPage(text) {
  const lines = text.split('\n');
  const page = { reviews: [] };
  let current = null;
  for (const raw of lines.slice(1)) {
    const line = raw.trimEnd();
    if (line.startsWith('- ')) {
      current = parseReviewLine(line);
      page.reviews.push(current);
      continue;
    }
    const trimmed = line.trim();
    if (trimmed.startsWith('More reviews:')) {
      page.nextCursor = extractCursor(trimmed);
      continue;
    }
    if (!current) continue;
    if (trimmed.startsWith('details: ')) current.details = trimmed.slice(9);
    else if (trimmed.startsWith('owner reply: ')) current.owner_reply = trimmed.slice(13);
  }
  return page;
}

function reviewPageFields(query) {
  return {
    place: query.place,
    sort: query.sort,
    language: query.language,
    original: query.original,
    limit: query.limit,
    cursor: query.cursor
  };
}

function assertReviewPlace(place) {
  if (/^https?:\/\//i.test(place)) throw invalid('reviews/review 地址中的 place 必须是地点 ID、CID 或 feature ID');
}

function pickSort(value) {
  if (!value) return 'relevant';
  if (!SORTS.has(value)) throw invalid('sort 必须是 relevant、newest、highest 或 lowest');
  return value;
}

function normalizeReviewQuery(fields, allowed) {
  checkKeys(fields, allowed);
  const place = fields.place;
  if (!place) throw invalid('评论地址缺少 place');
  return {
    place,
    sort: pickSort(fields.sort),
    language: fields.language || 'en',
    original: fields.original,
    limit: parseLimit(fields.limit, 1, 50, 20),
    cursor: fields.cursor,
    index: fields.index
  };
}

function buildReviewArgs(query) {
  const args = { place: query.place, sort: query.sort, language: query.language, limit: query.limit };
  if (query.original) args.original_language = query.original;
  if (query.cursor) args.cursor = query.cursor;
  return args;
}

async function readReviewPage(query, signal, ctx) {
  assertReviewPlace(query.place);
  const text = await callText(ctx, 'get_reviews', buildReviewArgs(query), signal);
  return parseReviewPage(text);
}

function reviewItemText(review) {
  const rating = review.rating == null ? '无评分' : `${review.rating}★`;
  const text = (review.text || '（无正文）').replace(/\s+/g, ' ');
  return `${rating} | ${review.date} | ${text}`;
}

function parseIndex(value) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1) throw invalid('index 必须是从 1 开始的整数');
  return n;
}

function normalizeMapQuery(fields) {
  checkKeys(fields, MAP_KEYS);
  const query = fields.query;
  if (!query) throw invalid('map 地址缺少 query');
  const lat = optNumber(fields.lat, 'lat');
  const lng = optNumber(fields.lng, 'lng');
  if ((lat === undefined) !== (lng === undefined)) throw invalid('lat 与 lng 必须同时提供');
  return {
    query,
    language: fields.language,
    region: fields.region,
    lat,
    lng,
    radius_km: optNumber(fields.radius_km, 'radius_km'),
    limit: parseLimit(fields.limit, 1, 20, 10),
    cursor: fields.cursor
  };
}

function mapAddressFields(query) {
  return {
    query: query.query,
    language: query.language,
    region: query.region,
    lat: query.lat,
    lng: query.lng,
    radius_km: query.radius_km,
    limit: query.limit,
    cursor: query.cursor
  };
}

async function searchMap(query, signal, ctx) {
  const args = { query: query.query, limit: query.limit };
  for (const [key, param] of Object.entries(MAP_ARGS)) {
    if (query[key] !== undefined) args[param] = query[key];
  }
  const text = await callText(ctx, 'search_places', args, signal);
  return parseSearch(text);
}

function pickId(ids) {
  if (!ids) return undefined;
  return [ids.place_id, ids.cid, ids.feature_id].find(value => isPresent(value));
}

async function resolveUrl(url, signal, ctx) {
  const text = await callText(ctx, 'resolve_place', { input: url }, signal);
  const found = {};
  for (const line of text.split('\n')) {
    const cut = line.indexOf(': ');
    if (cut > 0) found[line.slice(0, cut)] = line.slice(cut + 2).trim();
  }
  const id = [found.place_id, found.cid, found.feature_id].find(value => isPresent(value));
  if (!id) throw notFound('无法从该 Google Maps 链接解析出地点标识');
  return id;
}

async function resolvePlace(encoded, signal, ctx) {
  const input = decodePart(encoded, 'place');
  if (!input) throw invalid('缺少地点标识');
  const target = /^https?:\/\//i.test(input) ? await resolveUrl(input, signal, ctx) : input;
  const data = parsePlace(await callText(ctx, 'get_place', { place: target }, signal));
  const id = pickId(data.ids) || target;
  return {
    type: 'place',
    data,
    links: {
      reviews: {
        ref: full(`reviews=${encodeFields({ place: id, sort: 'relevant', language: 'en' })}`),
        text: '该地点的评论集合（默认按相关度、英文）'
      }
    }
  };
}

async function resolveMap(fields, signal, ctx) {
  const query = normalizeMapQuery(fields);
  const page = await searchMap(query, signal, ctx);
  const result = { type: 'map', data: { items: page.items } };
  if (page.nextCursor) {
    result.links = {
      next: {
        ref: full(`map=${encodeFields({ ...mapAddressFields(query), cursor: page.nextCursor })}`),
        text: '下一批地点候选'
      }
    };
  }
  return result;
}

async function resolveReviews(fields, signal, ctx) {
  const query = normalizeReviewQuery(fields, REVIEW_PAGE_KEYS);
  const page = await readReviewPage(query, signal, ctx);
  const base = reviewPageFields(query);
  const items = page.reviews.map((review, index) => ({
    ref: full(`review=${encodeFields({ ...base, index: index + 1 })}`),
    text: reviewItemText(review)
  }));
  const links = {
    place: { ref: full(`place=${encodeURIComponent(query.place)}`), text: '地点详情' }
  };
  if (page.nextCursor) {
    links.next = {
      ref: full(`reviews=${encodeFields({ ...base, cursor: page.nextCursor })}`),
      text: '下一页评论'
    };
  }
  return { type: 'reviews', data: { items }, links };
}

async function resolveReview(fields, signal, ctx) {
  const query = normalizeReviewQuery(fields, REVIEW_KEYS);
  const index = parseIndex(fields.index);
  const page = await readReviewPage(query, signal, ctx);
  const review = page.reviews[index - 1];
  if (!review) throw notFound('该页没有指定序号的评论');
  const base = reviewPageFields(query);
  return {
    type: 'review',
    data: review,
    links: {
      place: { ref: full(`place=${encodeURIComponent(query.place)}`), text: '地点详情' },
      page: { ref: full(`reviews=${encodeFields(base)}`), text: '所属评论页' }
    }
  };
}

const OBJECT_HANDLERS = {
  map: resolveMap,
  reviews: resolveReviews,
  review: resolveReview
};

export async function resolve(address, { signal, version }, ctx) {
  if (typeof address !== 'string') throw invalid();
  const cut = address.indexOf('=');
  if (cut <= 0) throw invalid();
  const kind = address.slice(0, cut);
  const body = address.slice(cut + 1);
  if (kind === 'place') return resolvePlace(body, signal, ctx);
  const handler = OBJECT_HANDLERS[kind];
  if (!handler) throw invalid('未知对象类型');
  return handler(parseFields(body), signal, ctx);
}

function recallLimit(options) {
  const n = Number(options?.recallLimit);
  return Number.isFinite(n) ? Math.min(20, Math.max(1, Math.trunc(n))) : 10;
}

function messageOf(error) {
  return error && error.message ? error.message : String(error);
}

export const engine = {
  id: 'gateway.search:scrapemapsapi-ef4c1408',
  group: 'gateway.search',
  name: 'scrapemapsapi-ef4c1408',
  displayName: 'ScrapeMapsAPI 地点搜索',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: ['pizzeria in Naples', 'coffee near 45.4642, 9.19']
  }],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const text = String(query ?? '').trim();
        if (!text) {
          return { ok: false, latencyMs: Date.now() - started, error: { kind: 'api', message: '查询不能为空' } };
        }
        const raw = await callText(ctx, 'search_places', { query: text, limit: recallLimit(options) }, options?.signal);
        const results = parseSearch(raw).items.map(item => ({ ref: item.ref, text: item.text }));
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return { ok: false, latencyMs: Date.now() - started, error: { kind: 'api', message: messageOf(error) } };
      }
    }
  }
};
