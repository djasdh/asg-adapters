import path from 'node:path';
import { fetchJson, githubHeaders } from './http.mjs';
import {
  compact,
  ensureDir,
  isPlainObject,
  readJson,
  writeJson,
} from './store.mjs';
import { loadPlatformSearchTerms } from './vocabulary.mjs';

const SEARCH_URL = 'https://api.github.com/search/repositories';
const PER_PAGE = 50;
const DEFAULT_BUDGET = 10;
const STATE_FILE = 'github.json';
const BASE_QUERY = 'mcp server in:name,description archived:false fork:false';
const LANGUAGES = [
  'TypeScript', 'JavaScript', 'Python', 'Go', 'Rust', 'Java',
  'C#', 'C++', 'Ruby', 'Kotlin', 'Swift', 'PHP',
];
const VERTICALS = [
  'database', 'browser automation', 'search', 'finance', 'security', 'devops',
  'cloud', 'productivity', 'communication', 'memory', 'filesystem', 'monitoring',
  'testing', 'email', 'calendar', 'maps', 'healthcare', 'legal', 'ecommerce',
  'blockchain', 'iot', 'translation', 'design', 'analytics',
];

function normalizeQuery(text) {
  return String(text).trim().replace(/\s+/g, ' ');
}

function uniqueQueries(queries) {
  const seen = new Set();
  const result = [];
  for (const raw of queries) {
    const query = normalizeQuery(raw);
    const key = query.toLowerCase();
    if (!query || seen.has(key)) continue;
    seen.add(key);
    result.push(query);
  }
  return result;
}

function interleave(groups) {
  const result = [];
  let index = 0;
  let active = true;
  while (active) {
    active = false;
    for (const group of groups) {
      if (index >= group.length) continue;
      result.push(group[index]);
      active = true;
    }
    index += 1;
  }
  return result;
}

function languageQueries() {
  return LANGUAGES.map((language) => (
    `mcp server in:name,description language:"${language}" archived:false fork:false`
  ));
}

function verticalQueries() {
  return VERTICALS.map((vertical) => (
    `${vertical} mcp server in:name,description archived:false fork:false`
  ));
}

function platformQueries(terms) {
  return terms.map((term) => (
    `${normalizeQuery(term)} mcp in:name,description archived:false fork:false`
  ));
}

export function buildQueries(terms = []) {
  const groups = [languageQueries(), verticalQueries(), platformQueries(terms)];
  return uniqueQueries(['公众号 mcp','telegram mcp','bilibili mcp','小红书 mcp','知乎 mcp',BASE_QUERY, ...interleave(groups)]);
}

function defaultGithubState() {
  return { version: 1, cursor: 0, results: {}, lastRunAt: null };
}

function isValidCursor(value) {
  return Number.isInteger(value) && value >= 0;
}

function normalizeGithubState(raw) {
  const base = defaultGithubState();
  if (!isPlainObject(raw)) return base;
  const state = { ...base, ...raw };
  if (!isValidCursor(state.cursor)) state.cursor = 0;
  if (!isPlainObject(state.results)) state.results = {};
  if (typeof state.lastRunAt !== 'string') state.lastRunAt = null;
  return state;
}

async function loadGithubState(dir) {
  const raw = await readJson(path.join(dir, STATE_FILE), null);
  return normalizeGithubState(raw);
}

async function saveGithubState(dir, state) {
  await writeJson(path.join(dir, STATE_FILE), state);
}

function parseBudget(value, max) {
  const parsed = Number.parseInt(String(value ?? ''), 10);
  if (Number.isFinite(parsed) && parsed >= 0) return Math.min(parsed, max);
  return Math.min(DEFAULT_BUDGET, max);
}

function selectQueries(queries, cursor, budget) {
  const total = queries.length;
  if (!total || budget <= 0) return [];
  const start = isValidCursor(cursor) ? cursor % total : 0;
  const limit = Math.min(budget, total);
  const selected = [];
  for (let offset = 0; offset < limit; offset += 1) {
    const index = (start + offset) % total;
    selected.push({ index, query: queries[index] });
  }
  return selected;
}

function normalizeTopics(raw) {
  if (!Array.isArray(raw)) return undefined;
  const seen = new Set();
  const topics = [];
  for (const value of raw) {
    if (typeof value !== 'string') continue;
    const topic = value.trim().toLowerCase();
    if (!topic || seen.has(topic)) continue;
    seen.add(topic);
    topics.push(topic);
  }
  return topics.length ? topics : undefined;
}

function githubCandidate(item) {
  const fullName = item.full_name;
  return compact({
    id: `github:${fullName.toLowerCase()}`,
    name: fullName,
    description: typeof item.description === 'string' ? item.description : '',
    repo: fullName,
    updatedAt: item.pushed_at ?? item.updated_at ?? undefined,
    stars: typeof item.stargazers_count === 'number' ? item.stargazers_count : undefined,
    topics: normalizeTopics(item.topics),
  });
}

function applySearchItems(state, items) {
  for (const item of items) {
    if (!isPlainObject(item)) continue;
    if (typeof item.full_name !== 'string') continue;
    if (!item.full_name.includes('/')) continue;
    state.results[item.full_name.toLowerCase()] = githubCandidate(item);
  }
}

async function searchRepositories(query, { fetchImpl, token }) {
  const params = new URLSearchParams({
    q: query,
    sort: 'stars',
    order: 'desc',
    per_page: String(PER_PAGE),
  });
  const url = `${SEARCH_URL}?${params.toString()}`;
  const data = await fetchJson(url, { fetchImpl, headers: githubHeaders(token) });
  return Array.isArray(data?.items) ? data.items : [];
}

function toIsoString(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isFinite(date.getTime())) return date.toISOString();
  return new Date().toISOString();
}

function envToken() {
  if (process.env.GITHUB_TOKEN) return process.env.GITHUB_TOKEN;
  if (process.env.GH_TOKEN) return process.env.GH_TOKEN;
  return '';
}

function requestedBudget(explicit) {
  if (explicit !== undefined && explicit !== null) return explicit;
  return process.env.GITHUB_SEARCH_BUDGET;
}

async function runGithubQueries({ dir, state, queries, selected, fetchImpl, token, now }) {
  for (const entry of selected) {
    const items = await searchRepositories(entry.query, { fetchImpl, token });
    applySearchItems(state, items);
    state.cursor = (entry.index + 1) % queries.length;
    state.lastRunAt = toIsoString(now);
    await saveGithubState(dir, state);
  }
}

export async function syncGitHub({
  dir,
  fetchImpl = fetch,
  now = new Date(),
  platformsPath,
  budget,
} = {}) {
  await ensureDir(dir);
  const state = await loadGithubState(dir);
  const terms = await loadPlatformSearchTerms(platformsPath);
  const queries = buildQueries(terms);
  const selected = selectQueries(queries, state.cursor, parseBudget(requestedBudget(budget), queries.length));
  const token = envToken();
  await runGithubQueries({ dir, state, queries, selected, fetchImpl, token, now });
  state.lastRunAt = toIsoString(now);
  await saveGithubState(dir, state);
  return state;
}

export async function loadGithubCandidates(dir) {
  const raw = await readJson(path.join(dir, STATE_FILE), null);
  const state = normalizeGithubState(raw);
  const candidates = Object.values(state.results).filter((item) => isPlainObject(item));
  candidates.sort((left, right) => String(left.id).localeCompare(String(right.id)));
  return candidates;
}
