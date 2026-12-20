import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { isPlainObject } from './store.mjs';

export const DEFAULT_PLATFORMS = {
  github: { name: 'GitHub', aliases: ['gh', 'git'] },
  gitlab: { name: 'GitLab', aliases: ['glab'] },
  slack: { name: 'Slack', aliases: ['slack bot'] },
  notion: { name: 'Notion', aliases: ['notion api'] },
  google_drive: { name: 'Google Drive', aliases: ['gdrive', 'google workspace'] },
  jira: { name: 'Jira', aliases: ['atlassian', 'confluence'] },
  linear: { name: 'Linear', aliases: ['linear app'] },
  figma: { name: 'Figma', aliases: ['figma api'] },
  discord: { name: 'Discord', aliases: ['discord bot'] },
  postgresql: { name: 'PostgreSQL', aliases: ['postgres', 'psql'] },
  mysql: { name: 'MySQL', aliases: ['mariadb'] },
  mongodb: { name: 'MongoDB', aliases: ['mongo'] },
  redis: { name: 'Redis', aliases: ['redis cache'] },
  stripe: { name: 'Stripe', aliases: ['stripe api'] },
  shopify: { name: 'Shopify', aliases: ['shopify api'] },
  aws: { name: 'AWS', aliases: ['amazon web services', 's3'] },
  azure: { name: 'Azure', aliases: ['microsoft azure'] },
  google_cloud: { name: 'Google Cloud', aliases: ['gcp', 'bigquery'] },
  docker: { name: 'Docker', aliases: ['container'] },
  kubernetes: { name: 'Kubernetes', aliases: ['k8s'] },
};

function cleanTerm(value) {
  if (typeof value !== 'string') return '';
  return value.trim();
}

function platformTermsOf(platform) {
  const terms = [];
  if (!isPlainObject(platform)) return terms;
  const name = cleanTerm(platform.name);
  if (name) terms.push(name);
  if (!Array.isArray(platform.aliases)) return terms;
  for (const alias of platform.aliases) {
    const term = cleanTerm(alias);
    if (term) terms.push(term);
  }
  return terms;
}

export function platformTerms(data) {
  const terms = new Set();
  if (!isPlainObject(data)) return [];
  for (const platform of Object.values(data)) {
    for (const term of platformTermsOf(platform)) terms.add(term);
  }
  return [...terms];
}

function platformsPathCandidates(explicitPath) {
  const paths = [];
  if (explicitPath) paths.push(explicitPath);
  paths.push(path.resolve(process.cwd(), 'vocabulary', 'platforms.json'));
  paths.push(path.resolve(import.meta.dirname, '..', '..', 'vocabulary', 'platforms.json'));
  return paths;
}

async function readPlatformsFile(file) {
  try {
    const text = await readFile(file, 'utf8');
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export async function loadPlatforms(explicitPath) {
  for (const file of platformsPathCandidates(explicitPath)) {
    const data = await readPlatformsFile(file);
    if (isPlainObject(data)) return data;
  }
  return null;
}

export async function loadPlatformSearchTerms(explicitPath) {
  const data = await loadPlatforms(explicitPath);
  if (!isPlainObject(data)) return platformTerms(DEFAULT_PLATFORMS);
  const terms = platformTerms(data);
  return terms.length ? terms : platformTerms(DEFAULT_PLATFORMS);
}
