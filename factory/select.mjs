import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  classifyCandidate,
  domains,
  getOfficialMeta,
  getServerRecord,
  isWithdrawnCandidate,
} from './normalize.mjs';

const DOMAIN_IDS = Object.keys(domains);
const TOTAL_QUOTA = DOMAIN_IDS.reduce((sum, id) => sum + (Number(domains[id]?.quota) || 0), 0) || 1;
const ADAPTER_RE = /^[a-z][a-z0-9-]{1,62}[a-z0-9]$/;
const RESERVED_ADAPTER_IDS = new Set(['web', 'file']);
const ADAPTER_WRAPPER_WORDS = new Set([
  'mcp', 'server', 'servers', 'api', 'tool', 'tools', 'plugin', 'connector', 'integration', 'official',
]);

function fold(value) {
  return String(value ?? '').normalize('NFKC').toLowerCase().trim();
}

function addKey(keys, value) {
  const key = String(value ?? '').trim();
  if (key) keys.add(key);
}

function hasText(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function hasList(value) {
  return Array.isArray(value) && value.length > 0;
}

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function stripRepoHost(parts) {
  const first = parts[0] ?? '';
  if (first.includes('.') || first === 'github.com' || first === 'gitlab.com') return parts.slice(1);
  return parts;
}

function repoTail(value) {
  const text = value.trim();
  if (!text.includes('://')) return text;
  try {
    return new URL(text).pathname;
  } catch {
    return text.replace(/^[a-z]+:\/\//i, '');
  }
}

function parseRepoValue(value) {
  if (!hasText(value)) return { repo: '', subfolder: '' };
  const raw = repoTail(value).replace(/^\/+|\/+$/g, '');
  const parts = stripRepoHost(raw.split('/').filter(Boolean));
  if (!parts.length) return { repo: '', subfolder: '' };
  const owner = parts[0];
  const name = (parts[1] ?? '').replace(/\.git$/i, '');
  if (!name) return { repo: owner, subfolder: '' };
  return { repo: `${owner}/${name}`, subfolder: parts.slice(2).join('/') };
}

function repositoryOf(server) {
  const repo = server?.repository;
  if (typeof repo === 'string') return { url: repo, subfolder: '' };
  if (repo && typeof repo === 'object') {
    return { url: typeof repo.url === 'string' ? repo.url : '', subfolder: repo.subfolder ?? '' };
  }
  return { url: '', subfolder: '' };
}

function candidateRepo(candidate, server) {
  const fromCandidate = parseRepoValue(candidate?.repo);
  const repository = repositoryOf(server);
  const fromServer = parseRepoValue(repository.url);
  const repo = fromCandidate.repo || fromServer.repo;
  return { repo, subfolder: fromCandidate.subfolder || fromServer.subfolder };
}

function candidateUrl(candidate, server) {
  if (hasText(candidate?.url)) return candidate.url.trim();
  const remotes = asArray(server?.remotes);
  for (const remote of remotes) {
    if (hasText(remote?.url)) return remote.url.trim();
  }
  return '';
}

function firstPresent(values) {
  for (const value of values) {
    if (value !== undefined && value !== null && value !== '') return value;
  }
  return undefined;
}

function candidateRevision(candidate, server) {
  const raw = firstPresent([candidate?.revision, candidate?.version, server?.version]);
  return raw === undefined ? '' : String(raw);
}

function candidateSubfolder(candidate, parsed, server) {
  const values = [
    candidate?.subfolder,
    candidate?.releaseUnit,
    server?.subfolder,
    repositoryOf(server).subfolder,
    parsed.subfolder,
  ];
  return values.find(hasText)?.trim() ?? '';
}

function addPackageKey(item, keys) {
  const identifier = item?.identifier;
  if (!hasText(identifier)) return;
  const registry = fold(firstPresent([item.registryType, item.registry_type, '']));
  addKey(keys, `pkg:${registry}:${fold(identifier)}`);
}

function packageKeys(server, keys) {
  for (const item of asArray(server?.packages)) addPackageKey(item, keys);
}

function canonicalUrl(value) {
  const text = String(value ?? '').trim();
  if (!text) return '';
  try {
    const url = new URL(text);
    const port = url.port ? `:${url.port}` : '';
    const pathname = url.pathname.replace(/\/+$/g, '');
    return `${url.protocol.toLowerCase()}//${url.hostname.toLowerCase()}${port}${pathname}${url.search}`;
  } catch {
    return text.toLowerCase();
  }
}

function identityKeys(candidate, parsed, server, url, id) {
  const keys = new Set();
  addKey(keys, id ? `id:${fold(id)}` : '');
  addKey(keys, url ? `url:${canonicalUrl(url)}` : '');
  addKey(keys, server?.name ? `server:${fold(server.name)}` : '');
  if (parsed.repo) {
    const unit = fold(candidateSubfolder(candidate, parsed, server));
    addKey(keys, `repo:${fold(parsed.repo)}#${unit || 'root'}`);
  }
  packageKeys(server, keys);
  return keys;
}

function hasSeenKey(keys, seen) {
  for (const key of keys) {
    if (seen.has(key)) return true;
  }
  return false;
}

function markKeys(keys, seen) {
  for (const key of keys) seen.add(key);
}

function parseTimestamp(value) {
  if (value === undefined || value === null || value === '') return 0;
  const time = Date.parse(String(value));
  return Number.isFinite(time) && time > 0 ? time : 0;
}

function candidateUpdatedAt(candidate, server, official) {
  const values = [candidate?.updatedAt, official?.updatedAt, official?.publishedAt, server?.updatedAt];
  for (const value of values) {
    const time = parseTimestamp(value);
    if (time) return time;
  }
  return 0;
}

function candidateDescription(candidate, server) {
  return String(candidate?.description ?? server?.description ?? '');
}

function candidateTopics(candidate) {
  return asArray(candidate?.topics)
    .filter(hasText)
    .map((topic) => topic.trim());
}

function candidateStars(candidate) {
  const stars = Number(candidate?.stars);
  return Number.isFinite(stars) && stars > 0 ? stars : 0;
}

function statusName(candidate, server, official) {
  const status = firstPresent([candidate?.status, server?.status, official?.status, '']);
  return fold(status);
}

function buildOutput(item, adapterId) {
  const result = { id: item.id, adapterId };
  if (item.repo) result.repo = item.repo;
  if (item.url) result.url = item.url;
  if (item.revision) result.revision = item.revision;
  if (item.package) result.package = item.package;
  result.name = item.name;
  result.domain = item.domain;
  result.platforms = item.platforms;
  result.objects = item.objects;
  if (item.server !== undefined) result.server = item.server;
  return result;
}

function isValidAdapterId(value) {
  if (typeof value !== 'string' || RESERVED_ADAPTER_IDS.has(value)) return false;
  return ADAPTER_RE.test(value);
}

function stableHash(value, length = 8) {
  return createHash('sha256').update(String(value)).digest('hex').slice(0, length);
}

function adapterIdentity(item) {
  return [item.id ?? '', item.repo ?? '', item.url ?? ''].join('\n');
}

function adapterTokens(source) {
  const tokens = fold(source).match(/[a-z0-9]+/g) ?? [];
  const kept = tokens.filter((token) => !ADAPTER_WRAPPER_WORDS.has(token));
  return kept.length ? kept : tokens;
}

function normalizeAdapterBase(base) {
  let current = base;
  if (!current) current = 'mcp';
  if (!/^[a-z]/.test(current)) current = `mcp-${current}`;
  if (RESERVED_ADAPTER_IDS.has(current)) current = `mcp-${current}`;
  return current.slice(0, 48).replace(/-+$/g, '') || 'mcp';
}

function adapterBase(item) {
  const source = item.name || item.id || '';
  const base = adapterTokens(source).join('-').slice(0, 36).replace(/-+$/g, '');
  return normalizeAdapterBase(base);
}

function generateAdapterId(item, usedIds) {
  const base = adapterBase(item);
  const identity = adapterIdentity(item);
  let adapterId = `${base}-${stableHash(identity)}`;
  let attempt = 0;
  while (usedIds.has(adapterId)) {
    attempt += 1;
    adapterId = `${base}-${stableHash(`${identity}:${attempt}`)}`;
  }
  return adapterId;
}

function makeAdapterId(item, usedIds, preferred) {
  if (isValidAdapterId(preferred) && !usedIds.has(preferred)) return preferred;
  return generateAdapterId(item, usedIds);
}

function buildClassificationMap(classifications) {
  const map = new Map();
  for (const entry of asArray(classifications)) {
    if (!entry || entry.id === undefined || entry.id === null) continue;
    map.set(String(entry.id), entry);
  }
  return map;
}

function mergeSeedClassification(seed, classification = {}) {
  const merged = { ...classification };
  if (hasText(seed.domain)) merged.domain = seed.domain;
  if (hasList(seed.platforms)) merged.platforms = seed.platforms;
  if (hasList(seed.objects)) merged.objects = seed.objects;
  return merged;
}

function emptyCoverage() {
  return { platforms: new Set(), objects: new Set(), access: new Set(), publishers:new Map() };
}

function publisher(item){
  return fold(item.repo?.split('/')[0] || item.id.split('/')[0]);
}

function markCoverage(coverage, item) {
  const key=publisher(item);
  coverage.publishers.set(key,(coverage.publishers.get(key)??0)+1);
  for (const platformId of item.platforms) coverage.platforms.add(platformId);
  for (const objectId of item.objects) coverage.objects.add(objectId);
  for (const accessId of item.access) coverage.access.add(accessId);
}

function itemName(candidate, server, id) {
  const raw = firstPresent([candidate.name, server.title, server.name, id]);
  return String(raw).trim() || id;
}

function newItemState(candidate, id, classification, parsed, server, official, url) {
  const c = candidate ?? {};
  const s = server ?? {};
  const meta = official ?? {};
  const classified = classifyCandidate(c, classification);
  const domain = DOMAIN_IDS.includes(classified.domain) ? classified.domain : 'other';
  return {
    id,
    repo: parsed.repo,
    url,
    revision: candidateRevision(c, s),
    name: itemName(c, s, id),
    package: c.package,
    domain,
    platforms: classified.platforms,
    objects: classified.objects,
    access: classified.access,
    relevance: classified.relevance,
    server: c.server === undefined ? undefined : c.server,
    keys: identityKeys(c, parsed, s, url, id),
    description: candidateDescription(c, s),
    topics: candidateTopics(c),
    stars: candidateStars(c),
    updatedMs: candidateUpdatedAt(c, s, meta),
    status: statusName(c, s, meta),
    isLatest: meta.isLatest === true,
  };
}

function seedObject(seed) {
  return typeof seed === 'string' ? { id: seed, name: seed } : (seed ?? {});
}

function sourceIdOf(source) {
  return String(source.id ?? source.server?.name ?? source.name ?? '').trim();
}

function preserveSeedList(values) {
  const seen = new Set();
  const output = [];
  for (const value of values) {
    if (typeof value !== 'string') continue;
    const trimmed = value.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    output.push(trimmed);
  }
  return output;
}

function normalizeSeed(seed, classification, usedIds) {
  const source = seedObject(seed);
  const id = sourceIdOf(source);
  if (!id) return null;
  const server = getServerRecord(source);
  const official = getOfficialMeta(source);
  const parsed = candidateRepo(source, server);
  const url = candidateUrl(source, server);
  const item = newItemState(source, id, mergeSeedClassification(source, classification), parsed, server, official, url);
  if (hasList(source.platforms)) item.platforms = preserveSeedList(source.platforms);
  if (hasList(source.objects)) item.objects = preserveSeedList(source.objects);
  item.adapterId = makeAdapterId(item, usedIds, source.adapterId);
  return item;
}

function prepareCandidate(candidate, classification, order) {
  if (!candidate || typeof candidate !== 'object') return null;
  if (isWithdrawnCandidate(candidate)) return null;
  const id = String(candidate.id ?? '').trim();
  if (!id) return null;
  const server = getServerRecord(candidate);
  const official = getOfficialMeta(candidate);
  const parsed = candidateRepo(candidate, server);
  const url = candidateUrl(candidate, server);
  const item = newItemState(candidate, id, classification, parsed, server, official, url);
  item.adapterIdPreferred = candidate.adapterId;
  item.order = order;
  return item;
}

function candidateIdOf(candidate) {
  if (!candidate || typeof candidate !== 'object') return '';
  return String(candidate.id ?? '').trim();
}

function descriptionScore(length) {
  if (length >= 40) return 0.5;
  if (length >= 12) return 0.25;
  return 0;
}

function dataScore(item) {
  const checks = [
    [item.url, 1.2], [item.repo, 0.7], [item.revision, 0.35],
    [item.topics.length, 0.45], [item.server, 0.45], [item.name, 0.15],
  ];
  let score = descriptionScore(item.description.length);
  for (const [present, weight] of checks) {
    if (present) score += weight;
  }
  // 有源码可核对输入输出的实现优先于只有营销说明的端点。
  return score + (item.repo ? 2 : 0) + Math.min(1.5, item.objects.length * 0.5);
}

function recencyScore(item, maxUpdated) {
  if (!item.updatedMs || maxUpdated <= 0) return 0;
  const ageDays = Math.max(0, (maxUpdated - item.updatedMs) / 86400000);
  return 1.5 / (1 + ageDays / 180);
}

function isAliveStatus(status) {
  return !status || status === 'active' || status === 'live' || status === 'published';
}

function maintenanceScore(item, maxUpdated) {
  let score = recencyScore(item, maxUpdated);
  if (isAliveStatus(item.status)) score += 0.2;
  if (item.isLatest) score += 0.15;
  return score;
}

function starsScore(stars) {
  if (!stars) return 0;
  return Math.min(0.55, Math.log10(1 + stars) * 0.12);
}

function accessFrequency(items) {
  const frequency = new Map();
  for (const item of items) {
    for (const accessId of item.access) {
      frequency.set(accessId, (frequency.get(accessId) ?? 0) + 1);
    }
  }
  return frequency;
}

function accessRarityBonus(item, frequency) {
  let bonus = 0;
  for (const accessId of item.access) {
    bonus += 0.22 / Math.sqrt(Math.max(1, frequency.get(accessId) ?? 1));
  }
  return Math.min(bonus, 0.9);
}

function baseScore(item, maxUpdated, frequency) {
  let score = dataScore(item);
  score += maintenanceScore(item, maxUpdated);
  score += starsScore(item.stars);
  score += accessRarityBonus(item, frequency);
  if (item.relevance === 'yes') score += 0.25;
  return score;
}

function publisherPenalty(item, coverage) {
  return Math.log2(1+(coverage.publishers.get(publisher(item))??0))*1.4;
}
function dynamicScore(item, coverage) {
  let newPlatforms = 0;
  let newObjects = 0;
  let newAccess = 0;
  for (const platformId of item.platforms) {
    if (!coverage.platforms.has(platformId)) newPlatforms += 1;
  }
  for (const objectId of item.objects) {
    if (!coverage.objects.has(objectId)) newObjects += 1;
  }
  for (const accessId of item.access) {
    if (!coverage.access.has(accessId)) newAccess += 1;
  }
  return item.baseScore - publisherPenalty(item,coverage)
    + Math.min(newPlatforms * 1.15, 2.6)
    + Math.min(newObjects * 0.85, 2.0)
    + Math.min(newAccess * 0.45, 1.0);
}

function compareNodes(a, b) {
  if (a.score !== b.score) return a.score - b.score;
  const idOrder = b.item.id.localeCompare(a.item.id);
  if (idOrder !== 0) return idOrder;
  return b.item.order - a.item.order;
}

function pickBetterChild(heap, left) {
  const right = left + 1;
  if (right < heap.length && compareNodes(heap[right], heap[left]) > 0) return right;
  return left;
}

function siftDown(heap, start, node) {
  let index = start;
  let left = index * 2 + 1;
  while (left < heap.length) {
    const child = pickBetterChild(heap, left);
    if (compareNodes(heap[child], node) <= 0) break;
    heap[index] = heap[child];
    index = child;
    left = index * 2 + 1;
  }
  heap[index] = node;
}

function heapPush(heap, node) {
  heap.push(node);
  let index = heap.length - 1;
  while (index > 0) {
    const parent = (index - 1) >> 1;
    if (compareNodes(heap[parent], node) >= 0) break;
    heap[index] = heap[parent];
    index = parent;
  }
  heap[index] = node;
}

function heapPop(heap) {
  if (!heap.length) return null;
  const top = heap[0];
  const last = heap.pop();
  if (heap.length) siftDown(heap, 0, last);
  return top;
}

function heapify(array) {
  for (let i = (array.length >> 1) - 1; i >= 0; i -= 1) siftDown(array, i, array[i]);
  return array;
}

function acceptItem(item, state) {
  const adapterId = makeAdapterId(item, state.usedIds, item.adapterId ?? item.adapterIdPreferred);
  state.usedIds.add(adapterId);
  state.results.push(buildOutput(item, adapterId));
  markCoverage(state.coverage, item);
}

function pickFromHeap(heap, count, state) {
  let picked = 0;
  while (picked < count && heap.length && state.results.length < state.limit) {
    const node = heapPop(heap);
    const fresh = dynamicScore(node.item, state.coverage);
    if (heap.length && fresh < heap[0].score) {
      heapPush(heap, { item: node.item, score: fresh });
      continue;
    }
    acceptItem(node.item, state);
    picked += 1;
  }
  return picked;
}

function prepareInputItems(candidates, classMap, seedKeys) {
  const items = [];
  for (let index = 0; index < candidates.length; index += 1) {
    const candidate = candidates[index];
    const id = candidateIdOf(candidate);
    const classification = id ? classMap.get(id) : undefined;
    const item = prepareCandidate(candidate, classification, index);
    if (!item || item.relevance === 'no') continue;
    if (hasSeenKey(item.keys, seedKeys)) continue;
    items.push(item);
  }
  return items;
}

function assignBaseScores(items, seeds) {
  const allItems = seeds.concat(items);
  const maxUpdated = allItems.reduce((max, item) => Math.max(max, item.updatedMs), 0);
  const frequency = accessFrequency(allItems);
  for (const item of items) item.baseScore = baseScore(item, maxUpdated, frequency);
}

function mergeUniqueValues(target, source) {
  for (const value of source) {
    if (!target.includes(value)) target.push(value);
  }
}

function mergeDuplicateItem(primary, duplicate) {
  mergeUniqueValues(primary.platforms, duplicate.platforms);
  mergeUniqueValues(primary.objects, duplicate.objects);
  mergeUniqueValues(primary.access, duplicate.access);
  if (duplicate.relevance === 'yes') primary.relevance = 'yes';
}

function findRoot(parent, index) {
  let current = index;
  while (parent[current] !== current) {
    parent[current] = parent[parent[current]];
    current = parent[current];
  }
  return current;
}

function unionRoots(parent, left, right) {
  const rootLeft = findRoot(parent, left);
  const rootRight = findRoot(parent, right);
  if (rootLeft !== rootRight) parent[rootRight] = rootLeft;
}

function indexItemKeys(item, index, keyOwner, parent) {
  for (const key of item.keys) {
    const other = keyOwner.get(key);
    if (other === undefined) {
      keyOwner.set(key, index);
      continue;
    }
    unionRoots(parent, index, other);
  }
}

function buildUnion(items) {
  const parent = items.map((_, index) => index);
  const keyOwner = new Map();
  for (let index = 0; index < items.length; index += 1) {
    indexItemKeys(items[index], index, keyOwner, parent);
  }
  return parent;
}

function dedupeSortedItems(items, seedKeys) {
  const parent = buildUnion(items);
  const reps = new Map();
  const unique = [];
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index];
    if (hasSeenKey(item.keys, seedKeys)) continue;
    const root = findRoot(parent, index);
    const existing = reps.get(root);
    if (existing) {
      mergeDuplicateItem(existing, item);
      continue;
    }
    reps.set(root, item);
    unique.push(item);
  }
  return unique;
}

function sortAndDedupe(items, seedKeys) {
  items.sort((a, b) => b.baseScore - a.baseScore || a.id.localeCompare(b.id) || a.order - b.order);
  return dedupeSortedItems(items, seedKeys);
}

function bucketsFor(items, coverage) {
  const buckets = new Map(DOMAIN_IDS.map((domainId) => [domainId, []]));
  for (const item of items) {
    const bucket = buckets.get(item.domain) ?? buckets.get('other');
    bucket.push({ item, score: dynamicScore(item, coverage) });
  }
  for (const bucket of buckets.values()) heapify(bucket);
  return buckets;
}

function effectiveQuota(domainId, limit) {
  const quota = Number(domains[domainId]?.quota) || 0;
  return Math.floor((quota * limit) / TOTAL_QUOTA);
}

function selectInitialQuotas(buckets, seedCounts, state) {
  for (const domainId of DOMAIN_IDS) {
    const quota = effectiveQuota(domainId, state.limit);
    const used = seedCounts.get(domainId) ?? 0;
    const remaining = Math.max(0, quota - used);
    if (remaining <= 0) continue;
    pickFromHeap(buckets.get(domainId), remaining, state);
  }
}

function selectOverflow(buckets, state) {
  const remaining = [];
  for (const heap of buckets.values()) {
    for (const node of heap) {
      node.score = dynamicScore(node.item, state.coverage);
      remaining.push(node);
    }
  }
  heapify(remaining);
  pickFromHeap(remaining, state.limit - state.results.length, state);
}

function registerSeed(seed, classMap, state) {
  const source = seedObject(seed);
  const id = sourceIdOf(source);
  if (!id) return null;
  const classification = classMap.get(id);
  const item = normalizeSeed(source, classification, state.usedIds);
  if (!item) return null;
  if (hasSeenKey(item.keys, state.seenKeys)) return null;
  state.usedIds.add(item.adapterId);
  markKeys(item.keys, state.seenKeys);
  state.seedCounts.set(item.domain, (state.seedCounts.get(item.domain) ?? 0) + 1);
  markCoverage(state.coverage, item);
  state.results.push(buildOutput(item, item.adapterId));
  return item;
}

function processSeeds(seeds, classMap, limit) {
  const state = {
    results: [],
    usedIds: new Set(),
    seenKeys: new Set(),
    seedCounts: new Map(),
    coverage: emptyCoverage(),
    limit,
  };
  const seedItems = [];
  for (const seed of seeds.slice(0, limit)) {
    const item = registerSeed(seed, classMap, state);
    if (item) seedItems.push(item);
  }
  return { state, seedItems };
}

function normalizedLimit(limit) {
  return Number.isInteger(limit) && limit > 0 ? limit : 0;
}

function readOptions(options) {
  const value = options ?? {};
  return {
    seeds: asArray(value.seeds),
    classifications: asArray(value.classifications),
    limit: normalizedLimit(value.limit ?? 1000),
  };
}

export function select(candidates, options) {
  const { seeds, classifications, limit } = readOptions(options);
  if (!limit) return [];
  const classMap = buildClassificationMap(classifications);
  const { state, seedItems } = processSeeds(seeds, classMap, limit);
  if (state.results.length >= limit) return state.results.slice(0, limit);
  const prepared = prepareInputItems(asArray(candidates), classMap, state.seenKeys);
  assignBaseScores(prepared, seedItems);
  const unique = sortAndDedupe(prepared, state.seenKeys);
  const buckets = bucketsFor(unique, state.coverage);
  selectInitialQuotas(buckets, state.seedCounts, state);
  if (state.results.length < limit) selectOverflow(buckets, state);
  return state.results;
}

function readJsonlIfExists(filePath) {
  if (!existsSync(filePath)) return null;
  const content = readFileSync(filePath, 'utf8');
  const rows = [];
  for (const line of content.split(/\r?\n/)) {
    const text = line.trim();
    if (!text) continue;
    try {
      const parsed = JSON.parse(text);
      if (parsed && typeof parsed === 'object') rows.push(parsed);
    } catch {
      // 忽略坏行，不让单条脏数据阻断整个批次。
    }
  }
  return rows;
}

function selectionIsFrozen(filePath, limit) {
  const existing = readJsonlIfExists(filePath);
  return Array.isArray(existing) && existing.length >= limit;
}

function runCli() {
  const cwd = process.cwd();
  const outputPath = path.resolve(cwd, 'batches/001/selection.jsonl');
  const limit = 1000;
  if (selectionIsFrozen(outputPath, limit)) return;
  const candidates = readJsonlIfExists(path.resolve(cwd, '.state/candidates.jsonl')) ?? [];
  const classifications = readJsonlIfExists(path.resolve(cwd, '.state/classifications.jsonl')) ?? [];
  const seeds = readJsonlIfExists(path.resolve(cwd, 'batches/001/seeds.jsonl')) ?? [];
  const results = select(candidates, { seeds, limit, classifications });
  mkdirSync(path.dirname(outputPath), { recursive: true });
  const body = results.map((row) => JSON.stringify(row)).join('\n');
  writeFileSync(outputPath, body + (body ? '\n' : ''), 'utf8');
  process.stdout.write(`${results.length}\n`);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) runCli();
