import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { chmod, mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pack } from '../factory/pack.mjs';
import { rememberBuild, reusableBuild } from '../factory/build-cache.mjs';

const put = async (path, content, mode = 0o644) => {
  await mkdir(dirname(path), { recursive: true }); await writeFile(path, content); await chmod(path, mode);
};
async function fixture(t) {
  const base = await mkdtemp(join(tmpdir(), 'asg-build-cache-')), cwd = join(base, 'work'), cacheFile = join(base, 'cache.json');
  t.after(() => rm(base, { recursive: true, force: true }));
  await put(join(cwd, 'src', 'asset.txt'), 'asset-v1\n'); await put(join(cwd, 'src', 'main.py'), 'print("v1")\n');
  await put(join(cwd, 'data', 'sub', 'file.txt'), 'data-v1\n');
  const dependency = { nodes: [
    { id: 'a', kind: 'asset', dependsOn: [], steps: [
      { op: 'assets', from: 'src/asset.txt', to: 'runtime/asset.txt' },
      { op: 'assets', from: 'data', to: 'runtime/data' },
    ] },
    { id: 'app', kind: 'local', dependsOn: ['a'], steps: [
      { op: 'python', entry: 'src/main.py' },
      { op: 'assemble', kind: 'python', entry: 'app/main.py', args: ['--stdio'] },
    ] },
  ] };
  const task = { adapterId: 'demo', target: `${process.platform}-${process.arch}`, model: 'm1' };
  for (const node of dependency.nodes) for (const step of node.steps) await pack(step, cwd);
  return { base, cwd, cacheFile, dependency, task };
}
test('实际 pack 构建：仅未使用业务证据变化时复用，实际输入或运行字节变化即 miss', async (t) => {
  const { cwd, cacheFile, dependency, task } = await fixture(t);
  const can = () => reusableBuild(cwd, dependency, task, cacheFile);
  await put(join(cwd, 'adapter', 'index.mjs'), 'export const x = 1;\n'); await put(join(cwd, 'business.dag.json'), '{"nodes":[]}\n');
  assert.equal(await rememberBuild(cwd, dependency, task, cacheFile), true); assert.equal(await can(), true);
  await put(join(cwd, 'adapter', 'index.mjs'), 'export const x = 2;\n'); await put(join(cwd, 'business.dag.json'), '{"nodes":[1]}\n');
  assert.equal(await can(), true);
  const input = join(cwd, 'src', 'asset.txt');
  await put(input, 'asset-v2\n'); assert.equal(await can(), false);
  await put(input, 'asset-v1\n'); assert.equal(await can(), true);
  await chmod(input, 0o755); assert.equal(await can(), false); await chmod(input, 0o644);
  const runtimeFile = join(cwd, 'runtime', 'asset.txt'), mode = Number((await stat(runtimeFile)).mode & 0o7777);
  await put(runtimeFile, 'tampered\n', mode); assert.equal(await can(), false);
  await put(runtimeFile, 'asset-v1\n', mode); assert.equal(await can(), true);
  await chmod(runtimeFile, 0o600); assert.equal(await can(), false); await chmod(runtimeFile, mode);
  assert.equal(await reusableBuild(cwd, dependency, { ...task, model: 'm2' }, cacheFile), false);
  const changed = structuredClone(dependency); changed.nodes[1].steps[1].args = ['--other'];
  assert.equal(await reusableBuild(cwd, changed, task, cacheFile), false);
  assert.equal(await can(), true);
});
test('python 只接受 op/entry，非封闭步骤和符号链接中间层一律 miss', async (t) => {
  const { cwd, cacheFile, dependency, task } = await fixture(t);
  assert.equal(await rememberBuild(cwd, dependency, task, cacheFile), true);
  const badDag = (step) => ({ nodes: [{ id: 'x', kind: 'build', dependsOn: [], steps: [step] }] });
  for (const step of [
    { op: 'python', entry: 'src/main.py', packages: [] }, { op: 'python', entry: 'src/main.py', requirements: 'requirements.txt' },
    { op: 'node', entry: 'src/main.py' }, { op: 'custom', command: ['true'] },
    { op: 'assets', from: 'src/asset.txt', to: 'dist/a.txt' }, { op: 'assemble', kind: 'python', entry: '../app/main.py' },
  ]) {
    const file = `${cacheFile}.bad`;
    assert.equal(await rememberBuild(cwd, badDag(step), task, file), false);
    assert.equal(await reusableBuild(cwd, badDag(step), task, file), false);
  }
  await symlink(join(cwd, 'data'), join(cwd, 'linked'));
  const linked = { nodes: [
    { id: 'a', kind: 'asset', steps: [{ op: 'assets', from: 'linked/sub/file.txt', to: 'runtime/x.txt' }] },
    { id: 'b', kind: 'local', steps: [{ op: 'assemble', kind: 'python', entry: 'app/main.py' }] },
  ] };
  assert.equal(await rememberBuild(cwd, linked, task, cacheFile), false);
  assert.equal(await reusableBuild(cwd, linked, task, cacheFile), false);
  assert.equal(await reusableBuild(cwd, dependency, task, cacheFile), true);
});
test('缓存位置、runtime.json/入口校验与损坏恢复', async (t) => {
  const { cwd, cacheFile, dependency, task } = await fixture(t);
  assert.equal(await reusableBuild(cwd, dependency, task), false);
  assert.equal(await reusableBuild(cwd, dependency, task, 'cache.json'), false);
  assert.equal(await rememberBuild(cwd, dependency, task, join(cwd, 'cache.json')), false);
  assert.equal(existsSync(join(cwd, 'cache.json')), false);
  await put(cacheFile, '{bad'); assert.equal(await reusableBuild(cwd, dependency, task, cacheFile), false);
  assert.equal(await rememberBuild(cwd, dependency, task, cacheFile), true);
  assert.equal(await reusableBuild(cwd, dependency, task, cacheFile), true);
  const meta = join(cwd, 'runtime', 'runtime.json'), original = await readFile(meta, 'utf8');
  await put(meta, JSON.stringify({ schema_version: 1, kind: 'node', entry: 'app/main.py', args: [] }));
  assert.equal(await reusableBuild(cwd, dependency, task, cacheFile), false);
  assert.equal(await rememberBuild(cwd, dependency, task, cacheFile), false);
  await put(meta, original);
  const entry = join(cwd, 'runtime', 'app', 'main.py'), entryMode = Number((await stat(entry)).mode & 0o7777);
  const entryText = await readFile(entry); await rm(entry);
  assert.equal(await reusableBuild(cwd, dependency, task, cacheFile), false);
  assert.equal(await rememberBuild(cwd, dependency, task, cacheFile), false);
  await put(entry, entryText, entryMode);
  assert.equal(await reusableBuild(cwd, dependency, task, cacheFile), true);
});
