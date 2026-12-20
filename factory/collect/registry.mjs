import path from 'node:path';
import { fetchJson } from './http.mjs';
import { repoFromUrl } from './repos.mjs';
import {
  compact,
  ensureDir,
  isPlainObject,
  readJson,
  writeCandidates,
  writeJson,
} from './store.mjs';

const REGISTRY_BASE = 'https://registry.modelcontextprotocol.io';
const PAGE_LIMIT = 100;
const OVERLAP_MS = 5 * 60 * 1000;
const OFFICIAL_META = 'io.modelcontextprotocol.registry/official';
const STATE_FILE = 'registry.json';

function toIsoString(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isFinite(date.getTime())) return date.toISOString();
  return new Date().toISOString();
}

function isValidCrawl(crawl) {
  if (!isPlainObject(crawl)) return false;
  return crawl.mode === 'full' || crawl.mode === 'incremental';
}

function normalizeRegistryState(raw) {
  const base = { version: 1, lastSyncedAt: null, crawl: null, servers: {} };
  if (!isPlainObject(raw)) return base;
  const state = { ...base, ...raw };
  if (!isPlainObject(state.servers)) state.servers = {};
  if (!isValidCrawl(state.crawl)) state.crawl = null;
  if (typeof state.lastSyncedAt !== 'string') state.lastSyncedAt = null;
  return state;
}

async function loadRegistryState(dir) {
  const raw = await readJson(path.join(dir, STATE_FILE), null);
  return normalizeRegistryState(raw);
}

async function saveRegistryState(dir, state) {
  await writeJson(path.join(dir, STATE_FILE), state);
}

function baseTimeOf(value, fallback) {
  const parsed = Date.parse(value);
  if (Number.isFinite(parsed)) return parsed;
  return fallback;
}

function buildCrawl(state, now) {
  if (isValidCrawl(state.crawl)) return { ...state.crawl, cursor: state.crawl.cursor ?? null };
  if (!state.lastSyncedAt) return { mode: 'full', since: null, cursor: null };
  const nowMs = Date.parse(toIsoString(now));
  const lastMs = baseTimeOf(state.lastSyncedAt, nowMs);
  return { mode: 'incremental', since: new Date(lastMs - OVERLAP_MS).toISOString(), cursor: null };
}

function buildRegistryUrl(crawl) {
  const params = new URLSearchParams({ limit: String(PAGE_LIMIT) });
  if (crawl.mode === 'full') params.set('version','latest');
  if (crawl.mode === 'incremental' && crawl.since) params.set('updated_since', crawl.since);
  if (crawl.cursor) params.set('cursor', crawl.cursor);
  return `${REGISTRY_BASE}/v0.1/servers?${params.toString()}`;
}

function officialMeta(item) {
  if (!isPlainObject(item)) return {};
  if (!isPlainObject(item._meta)) return {};
  const meta = item._meta[OFFICIAL_META];
  if (isPlainObject(meta)) return meta;
  return {};
}

function nonEmptyString(value) {
  if (typeof value !== 'string') return '';
  if (!value) return '';
  return value;
}

function serverFromItem(item) {
  if (!isPlainObject(item)) return null;
  if (!isPlainObject(item.server)) return null;
  if (!nonEmptyString(item.server.name)) return null;
  return item.server;
}

function officialUpdatedAt(official) {
  const updated = nonEmptyString(official.updatedAt);
  if (updated) return updated;
  const changed = nonEmptyString(official.statusChangedAt);
  if (changed) return changed;
  const published = nonEmptyString(official.publishedAt);
  if (published) return published;
  return null;
}

function shouldSkipItem(previous, updatedAt) {
  if (!previous) return false;
  if (!previous.updatedAt) return false;
  if (!updatedAt) return false;
  return previous.updatedAt > updatedAt;
}

function chooseStatus(official, previous) {
  const status = nonEmptyString(official.status);
  if (status) return status;
  if (!previous) return 'active';
  const oldStatus = nonEmptyString(previous.status);
  if (oldStatus) return oldStatus;
  return 'active';
}

function chooseUpdatedAt(updatedAt, previous) {
  if (updatedAt) return updatedAt;
  if (!previous) return null;
  const oldValue = nonEmptyString(previous.updatedAt);
  if (oldValue) return oldValue;
  return null;
}

function applyRegistryItem(state, item) {
  const server = serverFromItem(item);
  if (!server) return;
  const official = officialMeta(item);
  const updatedAt = officialUpdatedAt(official);
  const previous = state.servers[server.name];
  if (official.isLatest === false && previous?.server.version !== server.version) return;
  if (shouldSkipItem(previous, updatedAt)) return;
  state.servers[server.name] = {
    name: server.name,
    status: chooseStatus(official, previous),
    updatedAt: chooseUpdatedAt(updatedAt, previous),
    server,
  };
}

function nextCursorOf(page) {
  const metadata = isPlainObject(page.metadata) ? page.metadata : {};
  if (typeof metadata.nextCursor !== 'string') return null;
  if (!metadata.nextCursor) return null;
  return metadata.nextCursor;
}

function validateRegistryPage(page) {
  if (!isPlainObject(page) || !Array.isArray(page.servers)) {
    throw new Error('Invalid MCP Registry response: missing servers array');
  }
  return page;
}

function applyRegistryPage(state, rawPage) {
  const page = validateRegistryPage(rawPage);
  for (const item of page.servers) applyRegistryItem(state, item);
  return nextCursorOf(page);
}

function pickRemoteUrl(server) {
  const remotes = Array.isArray(server.remotes) ? server.remotes : [];
  const usable = remotes.filter((remote) => {
    if (typeof remote?.url !== 'string') return false;
    return /^https?:\/\//i.test(remote.url);
  });
  const preferred = usable.find((remote) => /^(streamable-http|streamablehttp|http|sse)$/i.test(String(remote.type ?? '')));
  const chosen = preferred ?? usable[0];
  return chosen?.url;
}

function serverRepo(server) {
  if (!isPlainObject(server.repository)) return undefined;
  return repoFromUrl(server.repository.url);
}

function serverTitle(server, name) {
  const title = nonEmptyString(server.title);
  if (title) return title;
  return name;
}

function serverDescription(server) {
  if (typeof server.description === 'string') return server.description;
  return '';
}

function optionalString(value) {
  if (typeof value === 'string') return value;
  return undefined;
}

function recordName(record, server) {
  const own = nonEmptyString(record.name);
  if (own) return own;
  return nonEmptyString(server.name);
}

function registryCandidate(record) {
  const server = isPlainObject(record.server) ? record.server : {};
  const name = recordName(record, server);
  return compact({
    id: `registry:${name}`,
    name: serverTitle(server, name),
    description: serverDescription(server),
    repo: serverRepo(server),
    url: pickRemoteUrl(server),
    version: optionalString(server.version),
    updatedAt: optionalString(record.updatedAt),
    status: optionalString(record.status),
    server: record.server,
  });
}

export function listRegistryCandidates(state) {
  const servers = isPlainObject(state?.servers) ? state.servers : {};
  const records = Object.values(servers);
  records.sort((left, right) => String(left.name).localeCompare(String(right.name)));
  return records.map(registryCandidate);
}

async function crawlRegistry(dir, state, crawl, fetchImpl) {
  let pages=0;
  for (;;) {
    const page = await fetchJson(buildRegistryUrl(crawl), { fetchImpl });
    const nextCursor = applyRegistryPage(state, page);
    if (nextCursor && nextCursor===crawl.cursor) throw Error('Registry 返回重复游标');
    crawl.cursor = nextCursor;
    if (!nextCursor) return;
    if (++pages%50===0) {
      console.log('Registry 分页',pages,'已收录',Object.keys(state.servers).length);
      await saveRegistryState(dir, state);
    }
  }
}

export async function syncRegistry({ dir, fetchImpl = fetch, now = new Date() }) {
  await ensureDir(dir);
  const state = await loadRegistryState(dir);
  const crawl = buildCrawl(state, now);
  crawl.startedAt ??= toIsoString(now);
  state.crawl = crawl;

  try {
    await crawlRegistry(dir, state, crawl, fetchImpl);
  } catch (error) {
    await saveRegistryState(dir, state);
    throw error;
  }

  state.crawl = null;
  state.lastSyncedAt = crawl.startedAt;
  await saveRegistryState(dir, state);
  await writeCandidates(dir, listRegistryCandidates(state));
  return state;
}

export async function loadRegistryCandidates(dir) {
  const raw = await readJson(path.join(dir, STATE_FILE), null);
  return listRegistryCandidates(normalizeRegistryState(raw));
}
