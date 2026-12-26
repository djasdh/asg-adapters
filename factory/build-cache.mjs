// 极简构建复用：只接受直接输入树可封闭的 assets、无依赖 python（仅 op/entry）与 assemble。
import { createHash } from 'node:crypto';
import { lstat, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
const sha = d => createHash('sha256').update(d).digest('hex');
const inside = (r, p) => p === r || p.startsWith(r + sep);
const plain = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const only = (o, ks) => plain(o) && Object.keys(o).every(k => ks.includes(k));
const rel = (r, p) => relative(r, p).split(sep).join('/');
const bad = m => { throw Error(m); };
async function real(p) { const s = await lstat(p); if (s.isSymbolicLink()) bad('symlink'); return s; }
// 相对路径逐段校验：不逃逸、不含 ..，中间层和目标都不能是符号链接。
async function pathIn(root, path) {
  if (typeof path !== 'string' || !path.trim() || path.includes('\0') || isAbsolute(path) || path.split(/[\\/]/).includes('..')) bad('path');
  const abs = resolve(root, path);
  if (!inside(root, abs) || abs === root || !(await real(root)).isDirectory()) bad('root');
  let cur = root;
  for (const part of relative(root, abs).split(sep)) { if (!part || part === '..') bad('part'); await real(cur = join(cur, part)); }
  return abs;
}
function runtimeRel(value) {
  if (typeof value !== 'string' || !value || value.includes('\0') || isAbsolute(value)) bad('entry');
  const clean = value.replaceAll('\\', '/');
  if (clean.startsWith('/') || /^[A-Za-z]:/.test(clean) || clean.split('/').some(p => !p || p === '.' || p === '..')) bad('entry');
  return clean;
}
async function collect(root, path, entries) {
  const abs = join(root, ...path.split('/')), info = await real(abs), mode = Number(info.mode & 0o7777);
  if (info.isDirectory()) { entries.set(path, { type: 'd', mode }); for (const name of (await readdir(abs)).sort()) await collect(root, `${path}/${name}`, entries); }
  else if (info.isFile()) entries.set(path, { type: 'f', mode, sha: sha(await readFile(abs)) });
  else bad('special');
}
function digest(entries) { return sha([...entries].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([p, e]) => e.type === 'f' ? `f\0${p}\0${e.mode}\0${e.sha}` : `d\0${p}\0${e.mode}`).join('\n')); }

async function state(cwd, dependency) {
  if (!plain(dependency) || !Array.isArray(dependency.nodes)) bad('dag');
  const runtime = join(cwd, 'runtime'), inputs = new Map(), steps = [];
  for (const node of dependency.nodes) {
    if (!plain(node) || (node.steps !== undefined && !Array.isArray(node.steps))) bad('node');
    for (const step of node.steps ?? []) {
      if (!plain(step) || typeof step.op !== 'string') bad('step');
      if (step.op === 'assets' || step.op === 'python') {
        if (step.op === 'assets' ? !only(step, ['op', 'from', 'to']) : !only(step, ['op', 'entry'])) bad('fields');
        const from = await pathIn(cwd, step[step.op === 'assets' ? 'from' : 'entry']), info = await real(from);
        if (inside(runtime, from) || !(info.isFile() || info.isDirectory()) || (step.op === 'python' && !info.isFile())) bad('input');
        if (step.op === 'python') steps.push({ op: 'python', from: rel(cwd, from), app: `app/${basename(from)}` });
        else {
          const dest = step.to === undefined ? join(runtime, basename(from)) : await pathIn(cwd, step.to); if (!inside(runtime, dest)) bad('dest');
          steps.push({ op: 'assets', from: rel(cwd, from), dest: rel(runtime, dest), dir: info.isDirectory() });
        }
      } else if (step.op === 'assemble') {
        if (!only(step, ['op', 'kind', 'entry', 'args']) || !['node', 'python', 'executable'].includes(step.kind)) bad('assemble');
        const args = step.args ?? []; if (!Array.isArray(args) || !args.every(a => typeof a === 'string')) bad('args');
        steps.push({ op: 'assemble', kind: step.kind, entry: runtimeRel(step.entry), args: [...args] });
      } else bad('op');
    }
  }
  for (const step of steps) if (step.from) await collect(cwd, step.from, inputs);
  const inputDigest = digest(inputs);
  if (!(await real(runtime)).isDirectory()) bad('runtime'); const out = new Map();
  for (const name of (await readdir(runtime)).sort()) await collect(runtime, name, out);
  const runtimeDigest = digest(out);
  for (const step of steps) {
    if (step.op === 'assets' && step.dir) { if (step.dest && out.get(step.dest)?.type !== 'd') bad('output'); }
    else if (step.op === 'assets') {
      const name = basename(step.from), target = step.dest === '' ? out.get(name) : out.get(step.dest)?.type === 'f' ? out.get(step.dest) : out.get(`${step.dest}/${name}`);
      if (target?.type !== 'f' || target.sha !== inputs.get(step.from)?.sha) bad('output');
    } else if (step.op === 'python' && (out.get('launcher.py')?.type !== 'f' || out.get(step.app)?.type !== 'f' || out.get(step.app)?.sha !== inputs.get(step.from)?.sha)) bad('output');
  }
  const last = steps.findLast(s => s.op === 'assemble'), meta = out.get('runtime.json'); if (!last || meta?.type !== 'f') bad('assemble');
  const raw = await readFile(join(runtime, 'runtime.json')), json = JSON.parse(raw.toString('utf8'));
  if (sha(raw) !== meta.sha || !plain(json) || json.schema_version !== 1 || json.kind !== last.kind || json.entry !== last.entry || !Array.isArray(json.args) || json.args.length !== last.args.length || json.args.some((a, i) => a !== last.args[i]) || out.get(last.entry)?.type !== 'f') bad('meta');
  return { inputs: inputDigest, runtime: runtimeDigest };
}
async function cachePath(cwd, cacheFile) {
  if (typeof cwd !== 'string' || !cwd.trim() || typeof cacheFile !== 'string' || !cacheFile.trim() || !isAbsolute(cacheFile)) bad('cache');
  const root = resolve(cwd), path = resolve(cacheFile); if (inside(root, path) || !(await real(root)).isDirectory()) bad('cache');
  let cur = '/';
  for (const part of path.split(sep).filter(Boolean)) { cur = join(cur, part); try { if ((await lstat(cur)).isSymbolicLink()) bad('link'); } catch (e) { if (e?.code === 'ENOENT') break; throw e; } }
  return { root, path };
}
function identity(root, task, dependency) { if (!plain(task) || !plain(dependency)) bad('identity'); return { task: sha(JSON.stringify(task)), dependency: sha(JSON.stringify(dependency)), env: sha(JSON.stringify([root, process.platform, process.arch, process.version])) }; }
async function readCache(path) { const info = await real(path), c = JSON.parse(await readFile(path, 'utf8')); if (!info.isFile() || !plain(c) || c.version !== 1 || typeof c.inputs !== 'string' || typeof c.runtime !== 'string' || typeof c.task !== 'string' || typeof c.dependency !== 'string' || typeof c.env !== 'string') bad('cache'); return c; }

export async function reusableBuild(cwd, dependency, task, cacheFile) {
  try {
    const { root, path } = await cachePath(cwd, cacheFile), id = identity(root, task, dependency), c = await readCache(path);
    if (c.task !== id.task || c.dependency !== id.dependency || c.env !== id.env) return false;
    const s = await state(root, dependency);
    return s.inputs === c.inputs && s.runtime === c.runtime;
  } catch { return false; }
}
export async function rememberBuild(cwd, dependency, task, cacheFile) {
  try {
    const { root, path } = await cachePath(cwd, cacheFile), id = identity(root, task, dependency), s = await state(root, dependency);
    await mkdir(dirname(path), { recursive: true, mode: 0o700 }); if (!(await real(dirname(path))).isDirectory()) return false;
    await writeFile(path, JSON.stringify({ version: 1, ...id, ...s }) + '\n', { encoding: 'utf8', mode: 0o600 });
    return true;
  } catch { return false; }
}
