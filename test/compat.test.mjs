import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';

const compat = resolve('bench/compat.mjs');
const run = (...args) => spawnSync(process.execPath, [compat, ...args], { encoding: 'utf8' });

async function writeManifest(root, id, manifest) {
  const delivery = join(root, id, 'delivery');
  await mkdir(delivery, { recursive: true });
  await writeFile(join(delivery, 'asg-extension.json'), JSON.stringify({ id, ...manifest }));
}

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'asg-compat-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const oldBatch = join(root, 'old'), newBatch = join(root, 'new'), staged = join(root, 'staged');
  await mkdir(oldBatch); await mkdir(newBatch);
  await writeManifest(oldBatch, 'demo', {
    objects: [
      { type: 'doc', ref_syntax: 'demo@doc=<id>', examples: ['demo@doc=1'] },
      { type: 'book', ref_syntax: 'demo@book=<date>:<isbn>', examples: ['demo@book=2026:1'] },
      { type: 'legacy', ref_syntax: 'demo@legacy=<id>', examples: ['demo@legacy=1'] },
    ],
    search_engines: [{ id: 'gateway.search:demo-old' }, { id: 'gateway.search:demo-keep' }],
  });
  await writeManifest(oldBatch, 'old-only', { objects: [{ type: 'x', ref_syntax: 'old-only@x=<id>' }] });
  // 新版目录是真实目录，内部 delivery 为指向阶段产物的符号链接。
  await writeManifest(staged, 'demo', {
    objects: [
      { type: 'doc', ref_syntax: 'demo@doc=<文档编号>', examples: ['demo@doc=2'] },
      { type: 'book', ref_syntax: 'demo@book=<date>?isbn=<isbn>', examples: ['demo@book=2026?isbn=1'] },
    ],
    search_engines: [{ id: 'gateway.search:demo-keep' }],
  });
  await mkdir(join(newBatch, 'demo'));
  await symlink(join(staged, 'demo', 'delivery'), join(newBatch, 'demo', 'delivery'));
  return { root, oldBatch, newBatch };
}

test('compat: 识别删除、语法变化、占位符改名、示例和搜索身份，并准确声明静态边界', async t => {
  const { root, oldBatch, newBatch } = await fixture(t);
  const result = run(oldBatch, newBatch);
  assert.equal(result.status, 0, result.stderr);
  const out = JSON.parse(result.stdout), demo = out.adapters.demo;
  assert.match(out.notice, /不能证明.*实际可读或不可读/);
  assert.equal(out.adapters['old-only'], undefined);
  assert.deepEqual(Object.keys(out.adapters), ['demo']);
  assert.equal(demo.id.changed, false);
  assert.deepEqual(demo.objects.removed, ['legacy']);
  assert.deepEqual(demo.refSyntaxChanged.map(row => row.type), ['book']);
  assert.deepEqual(demo.placeholderOnly.map(row => [row.type, row.oldPlaceholders, row.newPlaceholders]),
    [['doc', ['id'], ['文档编号']]]);
  assert.deepEqual(demo.examplesChanged.map(row => row.type), ['book', 'doc']);
  assert.deepEqual(demo.search.removed, ['gateway.search:demo-old']);
  assert.equal(demo.manualRegression, true);
  assert.deepEqual(out.summary, { adapters: 1, idChanged: 0, removedObjects: 1, refSyntaxChanged: 1,
    placeholderOnly: 1, examplesChanged: 2, removedSearch: 1, addedSearch: 0, manualRegression: 1 });
  assert.equal(out.strictFailed, false);
  assert.doesNotMatch(result.stdout + result.stderr, new RegExp(root.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
});

test('compat: 仅占位符改名不算破坏，严格模式通过；存在删除或结构变化时非零', async t => {
  const { oldBatch, newBatch } = await fixture(t);
  const only = await mkdtemp(join(tmpdir(), 'asg-compat-'));
  t.after(() => rm(only, { recursive: true, force: true }));
  const oldOnly = join(only, 'old'), newOnly = join(only, 'new');
  await writeManifest(oldOnly, 'demo', { objects: [{ type: 'doc', ref_syntax: 'demo@doc=<id>', examples: ['demo@doc=1'] }] });
  await writeManifest(newOnly, 'demo', { objects: [{ type: 'doc', ref_syntax: 'demo@doc=<编号>', examples: ['demo@doc=1'] }] });

  const ok = run(oldOnly, newOnly, '--strict');
  assert.equal(ok.status, 0, ok.stderr);
  const okOut = JSON.parse(ok.stdout);
  assert.equal(okOut.summary.placeholderOnly, 1);
  assert.equal(okOut.summary.manualRegression, 0);
  assert.equal(okOut.strictFailed, false);
  assert.match(ok.stderr, /严格模式通过/);

  const strict = run(oldBatch, newBatch, '--strict');
  assert.notEqual(strict.status, 0);
  const strictOut = JSON.parse(strict.stdout);
  assert.equal(strictOut.strict, true);
  assert.equal(strictOut.strictFailed, true);
  assert.match(strict.stderr, /严格模式未通过/);
  assert.doesNotMatch(strict.stdout + strict.stderr, /asg-compat-/);
});

test('compat: 新批次不是老批次子集时报错且不泄露路径', async t => {
  const root = await mkdtemp(join(tmpdir(), 'asg-compat-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const oldBatch = join(root, 'old'), newBatch = join(root, 'new');
  await writeManifest(oldBatch, 'demo', { objects: [] });
  await writeManifest(newBatch, 'fresh', { objects: [] });
  const result = run(oldBatch, newBatch);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /新批次包含老批次没有的适配器：fresh/);
  assert.equal(result.stdout, '');
  assert.doesNotMatch(result.stderr, new RegExp(root.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
});
