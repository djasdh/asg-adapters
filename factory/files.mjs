import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export const batch = 'batches/001';
export const read = path => readFileSync(path, 'utf8');
export const json = path => JSON.parse(read(path));
export const rows = path => existsSync(path) ? read(path).split('\n').filter(Boolean).map(x=>JSON.parse(x)) : [];
export function save(path, value) {
  mkdirSync(dirname(path), {recursive:true});
  writeFileSync(path, value);
}
export const saveJson = (path, value) => save(path, JSON.stringify(value,null,2)+'\n');
export const saveRows = (path, values) => save(path, values.map(v=>JSON.stringify(v)+'\n').join(''));
export const ID_RE = /^[a-z0-9][a-z0-9._-]{1,62}[a-z0-9]$/;
export function validId(id) {
  return typeof id === 'string' && ID_RE.test(id) && !['web','file'].includes(id);
}
export function tasks(){
  const selected=rows(`${batch}/selection.jsonl`);
  return selected.length===1000 ? selected : rows(`${batch}/seeds.jsonl`);
}
