import path from 'node:path';
import { fetchText, githubHeaders } from './http.mjs';
import { parseCommunity } from './repos.mjs';
import {
  ensureDir,
  isPlainObject,
  readJson,
  writeJson,
} from './store.mjs';

export { parseCommunity };

const README_URL = 'https://raw.githubusercontent.com/punkpeye/awesome-mcp-servers/main/README.md';
const README_API_URL = 'https://api.github.com/repos/punkpeye/awesome-mcp-servers/readme';
const SOURCE = 'punkpeye/awesome-mcp-servers';
const STATE_FILE = 'community.json';

function communityCandidate(repo) {
  return {
    id: `community:${repo.toLowerCase()}`,
    name: repo,
    description: '',
    repo,
  };
}

function normalizeCommunityState(raw) {
  const base = { version: 1, source: SOURCE, fetchedAt: null, repos: [], candidates: [] };
  if (!isPlainObject(raw)) return base;
  const state = { ...base, ...raw };
  if (!Array.isArray(state.candidates)) {
    state.candidates = Array.isArray(state.repos) ? state.repos.map(communityCandidate) : [];
  }
  return state;
}

async function readCommunityReadme(fetchImpl) {
  try {
    return await fetchText(README_URL, { fetchImpl });
  } catch (firstError) {
    const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '';
    const headers = githubHeaders(token, { Accept: 'application/vnd.github.raw+json' });
    try {
      return await fetchText(README_API_URL, { fetchImpl, headers });
    } catch {
      throw firstError;
    }
  }
}

function toIsoString(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isFinite(date.getTime())) return date.toISOString();
  return new Date().toISOString();
}

export async function syncCommunity({ dir, fetchImpl = fetch, now = new Date() } = {}) {
  await ensureDir(dir);
  const markdown = await readCommunityReadme(fetchImpl);
  const repos = parseCommunity(markdown);
  const state = {
    version: 1,
    source: SOURCE,
    fetchedAt: toIsoString(now),
    repos,
    candidates: repos.map(communityCandidate),
  };
  await writeJson(path.join(dir, STATE_FILE), state);
  return state;
}

export async function loadCommunityCandidates(dir) {
  const raw = await readJson(path.join(dir, STATE_FILE), null);
  const state = normalizeCommunityState(raw);
  return state.candidates.filter((item) => isPlainObject(item));
}
