const OWNER_PART = '[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})?';
const REPO_PART = '[A-Za-z0-9._-]+';

const RESERVED_OWNERS = new Set([
  'about', 'account', 'apps', 'collections', 'contact', 'copilot', 'customers',
  'dashboard', 'discussions', 'enterprise', 'events', 'explore', 'features',
  'issues', 'join', 'login', 'marketplace', 'models', 'new', 'notifications',
  'organizations', 'orgs', 'pricing', 'pulls', 'readme', 'resources', 'search',
  'security', 'settings', 'signup', 'site', 'solutions', 'sponsors', 'team',
  'topics', 'trending', 'users',
]);

function scanRegex() {
  return new RegExp(
    `(?<![A-Za-z0-9.-])(?:https?:\\/\\/)?(?:www\\.)?github\\.com\\/(${OWNER_PART})\\/(${REPO_PART})`,
    'gi',
  );
}

function urlRegex() {
  return new RegExp(
    `^https?:\\/\\/(?:www\\.)?github\\.com\\/(${OWNER_PART})\\/(${REPO_PART})(?:[/?#]|$)`,
    'i',
  );
}

function cleanRepoName(raw) {
  const trimmed = raw.replace(/[.,;:!?]+$/, '');
  return trimmed.replace(/\.git$/i, '');
}

function isValidOwner(owner) {
  return Boolean(owner) && !RESERVED_OWNERS.has(owner.toLowerCase());
}

function isValidRepoName(repo) {
  if (!repo || repo === '.' || repo === '..') return false;
  return repo.length <= 100;
}

function buildRepo(owner, rawRepo) {
  const repo = cleanRepoName(rawRepo);
  if (!isValidOwner(owner)) return null;
  if (!isValidRepoName(repo)) return null;
  return `${owner}/${repo}`;
}

export function repoFromUrl(value) {
  if (typeof value !== 'string') return undefined;
  const match = value.trim().match(urlRegex());
  if (!match) return undefined;
  return buildRepo(match[1], match[2]) ?? undefined;
}

export function parseCommunity(markdown) {
  const repos = [];
  if (typeof markdown !== 'string') return repos;
  const seen = new Set();
  for (const match of markdown.matchAll(scanRegex())) {
    const repo = buildRepo(match[1], match[2]);
    if (!repo) continue;
    const key = repo.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    repos.push(repo);
  }
  return repos;
}
