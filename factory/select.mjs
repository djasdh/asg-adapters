// 只核对名单身份、重复项和提交。输入为 JSONL，保留给定顺序和选材偏好。
import { execFile } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs, promisify } from 'node:util';

const exec = promisify(execFile);
const load = async file => (await readFile(file, 'utf8')).trim().split(/\r?\n/).filter(Boolean).map(JSON.parse);
const fields = ['repo', 'id', 'adapterId', 'url'];

export function select(candidates, previous, count) {
  const seen = new Set();
  const identity = row => fields.filter(k => row[k]).map(k => `${k}:${row[k].replace(/\/$/, '').toLowerCase()}`);
  for (const row of previous) for (const key of identity(row)) seen.add(key);
  const rows = [];
  for (const row of candidates) {
    const keys = identity(row);
    if (keys.some(k => seen.has(k))) continue;
    if (!row.id || !/^[\w.-]+\/[\w.-]+$/.test(row.repo ?? '') || !/^[a-f0-9]{40}$/.test(row.revision ?? '')
      || !/^[a-z0-9][a-z0-9._-]{1,62}[a-z0-9]$/.test(row.adapterId ?? '') || ['web','file'].includes(row.adapterId)) {
      throw Error(`候选缺少正确的身份或固定提交：${JSON.stringify(row)}`);
    }
    rows.push(row);
    keys.forEach(k => seen.add(k));
    if (rows.length === count) break;
  }
  if (rows.length !== count) throw Error(`去重后只有 ${rows.length} 项，需要 ${count} 项`);
  return rows;
}

async function verifyCommits(rows) {
  const queue = [...rows];
  await Promise.all(Array.from({length: 6}, async () => {
    while (queue.length) {
      const {repo, revision} = queue.shift();
      const [git, api] = await Promise.all([
        exec('git', ['ls-remote', `https://github.com/${repo}.git`, 'HEAD']),
        exec('gh', ['api', `repos/${repo}/git/commits/${revision}`, '--jq', '.sha']),
      ]);
      if (api.stdout.trim() !== revision || !git.stdout.trim()) throw Error(`无法确认 ${repo}@${revision}`);
      if (!git.stdout.startsWith(revision)) console.error(`${repo} 的 HEAD 已更新，保留已核实的固定提交`);
    }
  }));
}

if (import.meta.main) {
  const {values} = parseArgs({options: {
    input: {type:'string', default:'batches/002/selection.jsonl'},
    previous: {type:'string', multiple:true, default:['batches/001/results.jsonl']},
    count: {type:'string', default:'100'}, out: {type:'string'}, online: {type:'boolean'},
  }});
  const candidates = await load(values.input);
  const previous = (await Promise.all(values.previous.map(load))).flat();
  const rows = select(candidates, previous, Number(values.count));
  if (values.online) await verifyCommits(rows);
  if (values.out) await writeFile(resolve(values.out), rows.map(r => JSON.stringify(r)).join('\n') + '\n');
  console.log(`历史 ${previous.length} 项，候选 ${candidates.length} 项，选定 ${rows.length} 项。`);
}
