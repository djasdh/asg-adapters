import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

export function isPlainObject(value) {
  if (!value || typeof value !== 'object') return false;
  return !Array.isArray(value);
}

export async function ensureDir(dir) {
  await mkdir(dir, { recursive: true });
}

export async function readJson(file, fallback = null) {
  let text;
  try {
    text = await readFile(file, 'utf8');
  } catch {
    return fallback;
  }
  try {
    return JSON.parse(text);
  } catch {
    return fallback;
  }
}

async function writeTextAtomic(file, text) {
  const temp = `${file}.tmp`;
  await writeFile(temp, text, 'utf8');
  await rename(temp, file);
}

export async function writeJson(file, value) {
  await writeTextAtomic(file, `${JSON.stringify(value)}\n`);
}

export async function writeCandidates(dir, candidates) {
  const lines = candidates.map((candidate) => JSON.stringify(candidate));
  const text = lines.length ? `${lines.join('\n')}\n` : '';
  await writeTextAtomic(path.join(dir, 'candidates.jsonl'), text);
}

export function compact(value) {
  const result = {};
  for (const [key, item] of Object.entries(value)) {
    if (item !== undefined) result[key] = item;
  }
  return result;
}
