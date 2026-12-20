import { readFileSync } from 'node:fs';

const loadJson = (relative) => JSON.parse(readFileSync(new URL(relative, import.meta.url), 'utf8'));

export const platforms = loadJson('../vocabulary/platforms.json');
export const objects = loadJson('../vocabulary/objects.json');
export const relations = loadJson('../vocabulary/relations.json');
export const domains = loadJson('../config/domains.json');

const WRAPPER_WORDS = new Set([
  'mcp', 'server', 'servers', 'modelcontextprotocol', 'model', 'context', 'protocol',
  'tool', 'tools', 'plugin', 'plugins', 'connector', 'connectors', 'integration',
  'integrations', 'gateway', 'client', 'sdk', 'api', 'bot', 'official',
]);

const DOMAIN_ORDER = Object.keys(domains);
const CJK_RE = /[\u3400-\u9fff\uf900-\ufaff]/u;

function nfkc(value) {
  return String(value ?? '').normalize('NFKC');
}

function fold(value) {
  return nfkc(value).toLowerCase().trim();
}

function words(value) {
  return fold(value).match(/[\p{L}\p{N}+#]+/gu) ?? [];
}

function rawKey(value) {
  return words(value).join(' ');
}

function stripWrappers(tokens) {
  const kept = tokens.filter((token) => !WRAPPER_WORDS.has(token));
  return kept.length ? kept : tokens;
}

function cleanedKey(value) {
  return stripWrappers(words(value)).join(' ');
}

function slugify(value) {
  const raw = fold(value)
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '');
  return raw || 'unknown';
}

function putUnique(map, key, id) {
  const previous = map.get(key);
  if (previous === undefined) {
    map.set(key, id);
    return;
  }
  if (previous !== id) map.set(key, null);
}

function putMulti(map, key, id) {
  const list = map.get(key);
  if (!list) {
    map.set(key, [id]);
    return;
  }
  if (!list.includes(id)) list.push(id);
}

function addAliasTerms(map, id, entry) {
  const terms = [id, entry.name, ...(entry.aliases ?? [])];
  for (const term of terms) {
    const key = rawKey(term);
    if (key) putUnique(map, key, id);
  }
}

function addDomainHosts(map, id, entry) {
  for (const host of entry.domains ?? []) {
    const key = fold(host).replace(/^www\./, '').replace(/\/+$/, '');
    if (!key.includes('/')) putUnique(map, key, id);
  }
}

function buildAliasIndex(dictionary, includeDomains = false) {
  const index = new Map();
  const hostIndex = new Map();
  for (const [id, entry] of Object.entries(dictionary)) {
    addAliasTerms(index, id, entry);
    if (includeDomains) addDomainHosts(hostIndex, id, entry);
  }
  return { index, hostIndex };
}

const platformLookup = buildAliasIndex(platforms, true);
const objectLookup = buildAliasIndex(objects, false);
const domainLookup = buildAliasIndex(domains, false);

function matchLongestHost(host, index) {
  let current = fold(host).replace(/^www\./, '').replace(/\.$/, '');
  if (!current || !current.includes('.')) return '';
  for (;;) {
    const found = index.get(current);
    if (found === null) return '';
    if (found) return found;
    const dot = current.indexOf('.');
    if (dot < 0) return '';
    current = current.slice(dot + 1);
  }
}

function extractHost(value) {
  const text = fold(value);
  if (!text) return '';
  const candidate = text.includes('://') ? text : `https://${text}`;
  try {
    const url = new URL(candidate);
    return url.hostname.includes('.') ? url.hostname : '';
  } catch {
    return '';
  }
}

function lookupPlatformHost(host) {
  return matchLongestHost(host, platformLookup.hostIndex);
}

function withoutParens(value) {
  return String(value ?? '').replace(/\([^)]*\)/g, ' ');
}

function platformInputKeys(value) {
  const tokens = words(value);
  const bare = words(withoutParens(value));
  const keys = [
    tokens.join(' '), stripWrappers(tokens).join(' '),
    bare.join(' '), stripWrappers(bare).join(' '),
  ];
  return [...new Set(keys.filter(Boolean))];
}

function lookupAliasKey(value, lookup) {
  for (const key of platformInputKeys(value)) {
    const found = lookup.index.get(key);
    if (found) return found;
  }
  return '';
}

function findPlatform(raw) {
  const segments = raw.split('/').filter(Boolean);
  const last = segments.length ? segments[segments.length - 1] : raw;
  const fromLast = lookupAliasKey(last, platformLookup);
  if (fromLast) return fromLast;
  return lookupAliasKey(raw, platformLookup);
}

export function normalizePlatform(name) {
  const raw = fold(name);
  if (!raw) return '';
  const byHost = lookupPlatformHost(extractHost(raw));
  if (byHost) return byHost;
  const byAlias = findPlatform(raw);
  if (byAlias) return byAlias;
  return slugify(cleanedKey(raw) || raw);
}

export function normalizeObject(name) {
  const raw = fold(name);
  if (!raw) return '';
  const byAlias = lookupAliasKey(raw, objectLookup);
  if (byAlias) return byAlias;
  return slugify(cleanedKey(raw) || raw);
}

export function matchDomain(name) {
  const raw = fold(name);
  if (!raw) return '';
  return lookupAliasKey(raw, domainLookup);
}

export function normalizeDomain(name) {
  return matchDomain(name) || 'other';
}

function isAsciiKey(key) {
  return /^[a-z0-9+# ]+$/.test(key);
}

function putMatcherValue(map, key, id, multi) {
  if (multi) {
    putMulti(map, key, id);
    return;
  }
  putUnique(map, key, id);
}

function createMatcher() {
  return { values: new Map(), ascii: new Set(), mixed: new Map(), maxWords: 1 };
}

function addMatcherTerm(matcher, term, id, multi = false) {
  const key = rawKey(term);
  if (!key || key.length < 2) return;
  putMatcherValue(matcher.values, key, id, multi);
  if (isAsciiKey(key)) {
    matcher.ascii.add(key);
    matcher.maxWords = Math.max(matcher.maxWords, key.split(' ').length);
    return;
  }
  const first = key[0];
  const keys = matcher.mixed.get(first) ?? [];
  if (!keys.includes(key)) keys.push(key);
  matcher.mixed.set(first, keys);
}

function addGroupTerms(matcher, dictionary, fields, multi = false) {
  for (const [id, entry] of Object.entries(dictionary)) {
    for (const field of fields) {
      const value = entry[field];
      if (Array.isArray(value)) {
        for (const term of value) addMatcherTerm(matcher, term, id, multi);
      } else if (typeof value === 'string') {
        addMatcherTerm(matcher, value, id, multi);
      }
    }
  }
}

function buildMatcher(dictionary, fields, multi = false) {
  const matcher = createMatcher();
  addGroupTerms(matcher, dictionary, fields, multi);
  return matcher;
}

function addAsciiMatches(tokens, matcher, result) {
  for (let i = 0; i < tokens.length; i += 1) {
    let key = '';
    const end = Math.min(tokens.length, i + matcher.maxWords);
    for (let j = i; j < end; j += 1) {
      key = j === i ? tokens[j] : `${key} ${tokens[j]}`;
      if (matcher.ascii.has(key)) result.add(key);
    }
  }
}

function isAsciiWordChar(char) {
  return Boolean(char && /[a-z0-9]/i.test(char));
}

function boundaryOk(text, start, term) {
  const before = start > 0 ? text[start - 1] : '';
  const after = text[start + term.length] ?? '';
  if (isAsciiWordChar(term[0]) && isAsciiWordChar(before)) return false;
  if (isAsciiWordChar(term[term.length - 1]) && isAsciiWordChar(after)) return false;
  return true;
}

function addMixedMatches(normalized, matcher, result) {
  for (let i = 0; i < normalized.length; i += 1) {
    const keys = matcher.mixed.get(normalized[i]);
    if (!keys) continue;
    for (const key of keys) {
      const hit = normalized.startsWith(key, i) && boundaryOk(normalized, i, key);
      if (hit) result.add(key);
    }
  }
}

function collectMatcherKeys(text, matcher) {
  const result = new Set();
  const normalized = fold(text).replace(/\s+/g, ' ');
  const tokens = normalized.match(/[a-z0-9][a-z0-9+#]*/g) ?? [];
  addAsciiMatches(tokens, matcher, result);
  addMixedMatches(normalized, matcher, result);
  return result;
}

function emitMatcherValue(value, result) {
  if (!value) return;
  if (typeof value === 'string') {
    result.add(value);
    return;
  }
  for (const id of value) result.add(id);
}

function scanMatcher(text, matcher) {
  const result = new Set();
  for (const key of collectMatcherKeys(text, matcher)) {
    emitMatcherValue(matcher.values.get(key), result);
  }
  return result;
}

const platformMatcher = buildMatcher(platforms, ['name', 'aliases']);
const objectMatcher = buildMatcher(objects, ['name', 'aliases']);
const accessMatcher = buildMatcher(relations.access, ['name', 'aliases']);
const domainKeywordMatcher = buildMatcher(domains, ['keywords'], true);

export function getServerRecord(candidate) {
  const raw = candidate?.server;
  if (!raw || typeof raw !== 'object') return null;
  if (raw.server && typeof raw.server === 'object') return raw.server;
  return raw;
}

const OFFICIAL_META_KEY = 'io.modelcontextprotocol.registry/official';

function officialMetaOf(record) {
  const meta = record?._meta;
  if (!meta || typeof meta !== 'object') return null;
  const value = meta[OFFICIAL_META_KEY];
  if (value && typeof value === 'object') return value;
  return null;
}

export function getOfficialMeta(candidate) {
  const raw = candidate?.server;
  const sources = [officialMetaOf(getServerRecord(candidate)), officialMetaOf(raw), officialMetaOf(candidate)];
  for (const source of sources) {
    if (source) return source;
  }
  return {};
}

function addField(fields, value, weight) {
  if (value === undefined || value === null) return;
  const text = Array.isArray(value) ? value.filter(Boolean).join(' ') : String(value);
  if (text.trim()) fields.push({ text, weight });
}

export function candidateFields(candidate) {
  const c = candidate ?? {};
  const s = getServerRecord(c) ?? {};
  const fields = [];
  const values = [
    [c.name, 3], [c.title, 3], [c.description, 1.3], [c.topics, 2],
    [s.title, 2.5], [s.name, 1.5], [s.description, 1],
  ];
  for (const [value, weight] of values) addField(fields, value, weight);
  return fields;
}

function scoreFields(fields, matcher) {
  const scores = new Map();
  for (const field of fields) {
    for (const id of scanMatcher(field.text, matcher)) {
      scores.set(id, (scores.get(id) ?? 0) + field.weight);
    }
  }
  return scores;
}

function pickScored(scores, limit) {
  return [...scores.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([id]) => id);
}

function extractHostsFromValue(value, hosts) {
  if (typeof value !== 'string') return;
  const matches = value.toLowerCase().match(/(?:https?:\/\/)?(?:[a-z0-9-]+\.)+[a-z]{2,}(?::\d+)?/g) ?? [];
  for (const match of matches) {
    const host = extractHost(match);
    if (host) hosts.add(host);
  }
}

function candidateHosts(candidate) {
  const server = getServerRecord(candidate);
  const hosts = new Set();
  extractHostsFromValue(candidate?.url, hosts);
  extractHostsFromValue(server?.websiteUrl, hosts);
  for (const remote of server?.remotes ?? []) extractHostsFromValue(remote?.url, hosts);
  return [...hosts];
}

function scorePlatformHosts(candidate, scores) {
  for (const host of candidateHosts(candidate)) {
    const platformId = lookupPlatformHost(host);
    if (platformId) scores.set(platformId, (scores.get(platformId) ?? 0) + 4);
  }
}

function detectAccess(fields) {
  return pickScored(scoreFields(fields, accessMatcher), 5);
}

function classificationList(items, normalizeFn) {
  if (!Array.isArray(items)) return [];
  return [...new Set(items.map((item) => normalizeFn(item)).filter(Boolean))];
}

function relevanceOf(classification) {
  const value = fold(classification?.relevance);
  if (value === 'no' || value === 'reject' || value === 'exclude') return 'no';
  if (value === 'yes' || value === 'relevant') return 'yes';
  return 'unknown';
}

function addPlatformCategories(platformIds, scores) {
  for (const platformId of platformIds) {
    const categories = platforms[platformId]?.categories ?? [];
    for (let i = 0; i < categories.length; i += 1) {
      const weight = i === 0 ? 3 : 1.8;
      scores.set(categories[i], (scores.get(categories[i]) ?? 0) + weight);
    }
  }
}

function addKeywordMatch(key, weight, scores) {
  const domainIds = domainKeywordMatcher.values.get(key);
  if (!Array.isArray(domainIds)) return;
  for (const domainId of domainIds) {
    scores.set(domainId, (scores.get(domainId) ?? 0) + weight);
  }
}

function addKeywordScores(fields, scores) {
  for (const field of fields) {
    const keys = collectMatcherKeys(field.text, domainKeywordMatcher);
    for (const key of keys) addKeywordMatch(key, field.weight, scores);
  }
}

function addChineseSignal(fields, scores) {
  const text = fields.map((field) => field.text).join(' ');
  if (!CJK_RE.test(text)) return;
  const cjkCount = (text.match(/[\u3400-\u9fff\uf900-\ufaff]/gu) ?? []).length;
  if (cjkCount / Math.max(1, text.length) >= 0.08) {
    scores.set('chinese', (scores.get('chinese') ?? 0) + 1.4);
  }
}

function pickDomain(scores) {
  let best = 'other';
  let bestScore = 0;
  for (const domainId of DOMAIN_ORDER) {
    const score = scores.get(domainId) ?? 0;
    if (score > bestScore) {
      best = domainId;
      bestScore = score;
    }
  }
  return best;
}

function inferDomain(fields, platformIds) {
  const scores = new Map();
  addPlatformCategories(platformIds, scores);
  addKeywordScores(fields, scores);
  addChineseSignal(fields, scores);
  return pickDomain(scores);
}

function inferPlatforms(candidate, fields) {
  const scores = scoreFields(fields, platformMatcher);
  scorePlatformHosts(candidate, scores);
  return pickScored(scores, 5);
}

function inferObjects(fields) {
  return pickScored(scoreFields(fields, objectMatcher), 6);
}

function classifyPlatforms(classification, inferred) {
  const given = classificationList(classification?.platforms, normalizePlatform);
  return given.length ? given : inferred;
}

function classifyObjects(classification, inferred) {
  const given = classificationList(classification?.objects, normalizeObject);
  return given.length ? given : inferred;
}

function classifyDomain(classification, fields, platformIds) {
  const given = matchDomain(classification?.domain);
  return given || inferDomain(fields, platformIds);
}

export function classifyCandidate(candidate, classification = {}) {
  const fields = candidateFields(candidate);
  const inferredPlatforms = inferPlatforms(candidate, fields);
  const platformsOut = classifyPlatforms(classification, inferredPlatforms);
  const inferredObjects = inferObjects(fields);
  return {
    domain: classifyDomain(classification, fields, platformsOut),
    platforms: platformsOut,
    objects: classifyObjects(classification, inferredObjects),
    access: detectAccess(fields),
    relevance: relevanceOf(classification),
  };
}

const WITHDRAWN_RE = /withdraw|deleted|deprecated|removed|revoked|retired/;

export function isWithdrawnCandidate(candidate) {
  const server = getServerRecord(candidate);
  const official = getOfficialMeta(candidate);
  const statuses = [candidate?.status, server?.status, official.status];
  return statuses.some((status) => typeof status === 'string' && WITHDRAWN_RE.test(status.toLowerCase()));
}
