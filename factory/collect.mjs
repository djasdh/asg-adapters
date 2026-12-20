import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadCommunityCandidates, syncCommunity } from './collect/community.mjs';
import { loadGithubCandidates, syncGitHub } from './collect/github.mjs';
import { loadRegistryCandidates, syncRegistry } from './collect/registry.mjs';
import { ensureDir, writeCandidates } from './collect/store.mjs';

export { parseCommunity } from './collect/repos.mjs';
export { syncRegistry } from './collect/registry.mjs';

function mergeById(groups) {
  const byId = new Map();
  for (const list of groups) {
    for (const candidate of list) {
      if (!candidate || typeof candidate.id !== 'string') continue;
      if (byId.has(candidate.id)) continue;
      byId.set(candidate.id, candidate);
    }
  }
  return [...byId.values()];
}

async function loadAllCandidates(dir) {
  const registry = await loadRegistryCandidates(dir);
  const github = await loadGithubCandidates(dir);
  const community = await loadCommunityCandidates(dir);
  return mergeById([registry, github, community]);
}

async function runSource(name, task, errors) {
  try {
    await task();
  } catch (error) {
    errors.push({ name, error });
    const message = error?.message ?? String(error);
    console.error(`[collect] ${name} 同步失败（继续其他来源）: ${message}`);
  }
}

async function main() {
  const dir = path.join(process.cwd(), '.state');
  await ensureDir(dir);
  const now = new Date();
  const errors = [];
  await runSource('registry', () => syncRegistry({ dir, now }), errors);
  await runSource('github', () => syncGitHub({ dir, now }), errors);
  await runSource('community', () => syncCommunity({ dir, now }), errors);
  const candidates = await loadAllCandidates(dir);
  const output = path.join(dir, 'candidates.jsonl');
  await writeCandidates(dir, candidates);
  console.log(`[collect] 已输出 ${candidates.length} 条候选: ${output}`);
  if (errors.some((item) => item.name === 'registry')) process.exitCode = 1;
}

function isMainModule() {
  const entry = process.argv[1];
  if (!entry) return false;
  return pathToFileURL(path.resolve(entry)).href === import.meta.url;
}

if (isMainModule()) {
  main().catch((error) => {
    console.error('[collect] 运行失败:', error);
    process.exitCode = 1;
  });
}
