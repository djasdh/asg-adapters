import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { observationBaselines } from '../factory/probe.mjs';

const audit = resolve('bench/audit.mjs');
const sha = value => createHash('sha256').update(value).digest('hex');
const run = root => spawnSync(process.execPath, [audit, root], { encoding: 'utf8' });

// 构造可离线核验的最小新式交付包；实验来自 observationBaselines，避免自报一致性。
async function workspace(root, name = 'demo') {
  const cwd = join(root, name), id = name, revision = 'a'.repeat(40);
  await Promise.all(['adapter', 'delivery', 'experiments', 'observations'].map(dir => mkdir(join(cwd, dir), { recursive: true })));
  const manifest = {
    api_version: 2, id, name: '演示文档库', version: '1.0.0', entry: 'index.mjs', services: ['mcp'], provides: [],
    objects: [{ type: 'doc', description: '按文档编号读取标题和正文', aliases: ['文档'], ref_syntax: `${id}@doc=<id>`,
      examples: [`${id}@doc=1`, `${id}@doc=2`], schema: { type: 'object' } }], search_engines: [],
  };
  const sources = { read: { type: 'mcp', adapter_only: true, tool: 'read', transport: { type: 'http', url: 'https://example.org/mcp' } } };
  const node = { id: 'doc', kind: 'object', type: 'doc', ref: `${id}@doc=1`, examples: [`${id}@doc=1`, `${id}@doc=2`],
    dependsOn: [], evidence: ['doc-0', 'doc-1'], observation: { tool: 'read', source: 'read', sha256: '' } };
  const trace = { version: 1, session: { transport: 'stdio', server: { name: 'test', version: '1' }, capturedAt: '2026-01-01T00:00:00Z' },
    tool: 'read', source: 'read', node: { id: 'doc', kind: 'object', type: 'doc' }, markers: [{ from: 'data.title', to: 'data.title' }],
    runs: [{ input: `${id}@doc=1`, args: { id: '1' }, value: { type: 'doc', data: { title: '原始实验标题' } } },
      { input: `${id}@doc=2`, args: { id: '2' }, value: { type: 'doc', data: { title: '第二篇' } } }] };
  const raw = JSON.stringify(trace) + '\n';
  node.observation.sha256 = sha(raw);
  await writeFile(join(cwd, 'observations/doc.trace.json'), raw);
  for (const exp of await observationBaselines(cwd, node)) {
    await writeFile(join(cwd, 'experiments', `${exp.id}.json`), JSON.stringify(exp));
  }
  const draft = { adapterId: id, version: '1.0.0', repo: 'example/demo', objects: ['doc'],
    capabilities: [{ tool: 'object', sourceId: id, capability: { type: 'doc', searchable: false } }] };
  const report = { adapterId: id, plan: { fullyRemote: true },
    replay: { status: 'passed', issues: [], unknown: [], nodes: [], businessOrder: ['doc'], types: { manifest: ['doc'], business: ['doc'] } },
    inspections: [{ source: 'read', status: 'passed' }],
    gateway: { ack: { id, repository: `pack_${sha(id).slice(0, 16)}`, version: '1.0.0', packageSha256: 'b'.repeat(64),
      installed: true, loaded: true, available: 'full', changed: false },
    capabilities: [{ tool: 'object', sourceId: id, capability: { type: 'doc', searchable: false } }], smoke: [] } };
  const json = (file, value) => writeFile(join(cwd, file), JSON.stringify(value, null, 2) + '\n');
  await Promise.all([
    json('task.json', { adapterId: id, revision, repo: 'example/demo' }),
    json('deployment.json', { fullyRemote: true }),
    json('dependency.dag.json', { nodes: [{ id: 'remote', kind: 'remote', dependsOn: [] }] }),
    json('business.dag.json', { nodes: [node] }),
    json('adapter/asg-extension.json', manifest),
    json('adapter/gateway.yaml', { search: { sources } }),
    json('delivery/delivery.json', { id, revision, sources, draft, smoke: [] }),
    json('delivery/asg-extension.json', manifest),
    json('generation.json', { adapterId: id, revision, model: 'test', usage: [], promptSha256: 'c'.repeat(64),
      attempts: [{ state: 'generated' }], state: 'generated', replay: 'passed', fullyRemote: true }),
    json('report.json', report),
  ]);
  const code = 'export async function resolve(address, options, ctx) {\n  return { type: "doc", data: await ctx.mcp.call("read", { id: address }) };\n}\n';
  await Promise.all([
    writeFile(join(cwd, 'adapter/index.mjs'), code), writeFile(join(cwd, 'delivery/index.mjs'), code),
    writeFile(join(cwd, 'delivery/install.mjs'), '// install\n'), writeFile(join(cwd, 'delivery/README.md'), '# 演示\n'),
  ]);
  return { cwd, id, node, async patch(file, change) {
    const path = join(cwd, file), data = JSON.parse(await readFile(path, 'utf8'));
    await json(file, change(data) ?? data);
  } };
}

test('audit: 完整离线核验通过且不泄露本机路径或原始实验内容', async t => {
  const root = await mkdtemp(join(tmpdir(), 'asg-audit-')); t.after(() => rm(root, { recursive: true, force: true }));
  await workspace(root);
  const result = run(root);
  assert.equal(result.status, 0, result.stderr);
  const out = JSON.parse(result.stdout), item = out.adapters.demo;
  assert.equal(out.summary.adapters, 1);
  assert.equal(item.quality.ok, true);
  assert.equal(item.coverage.ok, true);
  assert.equal(item.digests.runtime, 'none');
  assert.equal(item.install.loaded, true);
  assert.deepEqual(item.experiments, { total: 2, simulated: 0, verified: 2, unverified: 0, mismatch: 0, missing: 0, invalid: 0, withoutEvidence: 0 });
  assert.equal(item.provenance.recorded, 1);
  assert.match(result.stderr, /仅离线只读/);
  assert.doesNotMatch(result.stdout, new RegExp(root.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.doesNotMatch(result.stdout, /原始实验标题/);
});

test('audit: 区分模拟、失配、无法核对、缺失与无效实验并报告文件/摘要/来源问题', async t => {
  const root = await mkdtemp(join(tmpdir(), 'asg-audit-')); t.after(() => rm(root, { recursive: true, force: true }));
  const { cwd, patch } = await workspace(root);
  const extra = { id: 'extra', kind: 'object', type: 'doc', ref: 'demo@doc=3', dependsOn: [],
    evidence: ['extra-sim', 'extra-unverified', 'extra-missing', 'extra-bad'] };
  const expFile = join(cwd, 'experiments/doc-1.json');
  await writeFile(expFile, (await readFile(expFile, 'utf8')).replace('"第二篇"', '"X-LEAK"'));
  await Promise.all([
    writeFile(join(cwd, 'experiments/extra-sim.json'), JSON.stringify({ id: 'extra-sim', node: 'extra', simulated: true })),
    writeFile(join(cwd, 'experiments/extra-unverified.json'), JSON.stringify({ id: 'extra-unverified', node: 'extra' })),
    writeFile(join(cwd, 'experiments/extra-bad.json'), '{bad'),
    unlink(join(cwd, 'delivery/README.md')),
    writeFile(join(cwd, 'delivery/runtime.bin'), 'abc'),
  ]);
  await patch('business.dag.json', data => ({ ...data, nodes: [...data.nodes, extra] }));
  const runtime = { file: 'runtime.bin', sha256: '0'.repeat(64), size: 3, target: 'linux-x64' };
  await patch('delivery/delivery.json', data => ({ ...data, runtime }));
  await patch('report.json', data => ({ ...data, runtime }));
  const result = run(root);
  assert.equal(result.status, 0, result.stderr);
  const item = JSON.parse(result.stdout).adapters.demo;
  assert.deepEqual(item.experiments, { total: 6, simulated: 1, verified: 1, unverified: 1, mismatch: 1, missing: 1, invalid: 1, withoutEvidence: 0 });
  assert.equal(item.digests.runtime, 'mismatch');
  assert.deepEqual(item.files.missing, ['delivery/README.md']);
  assert.ok(item.provenance.unknown >= 1);
  assert.doesNotMatch(result.stdout, /X-LEAK/);
});

test('audit: overlay 按 id 替换或新增并保留旧包质量问题', async t => {
  const root = await mkdtemp(join(tmpdir(), 'asg-audit-')); t.after(() => rm(root, { recursive: true, force: true }));
  const base = join(root, 'base'), overlay = join(root, 'overlay');
  await mkdir(base); await mkdir(overlay);
  await workspace(base, 'demo');
  const replaced = await workspace(overlay, 'demo');
  await replaced.patch('report.json', data => {
    const {available,...ack}=data.gateway.ack;
    data.gateway.ack={...ack,availability:'partial'};
  });
  await replaced.patch('adapter/asg-extension.json', data => ({ ...data, objects: data.objects.map(({ aliases, ...rest }) => rest) }));
  await replaced.patch('delivery/asg-extension.json', data => ({ ...data, objects: data.objects.map(({ aliases, ...rest }) => rest) }));
  await workspace(overlay, 'fresh');
  const result = spawnSync(process.execPath, [audit, base, '--overlay', overlay], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const out = JSON.parse(result.stdout);
  assert.deepEqual(out.overlay, { replaced: ['demo'], added: ['fresh'] });
  assert.equal(out.adapters.demo.quality.ok, false);
  assert.equal(out.adapters.demo.install.available, 'partial');
  assert.deepEqual(out.adapters.demo.install.issues, []);
  assert.match(out.adapters.demo.quality.issues[0], /aliases/);
  assert.equal(out.adapters.fresh.quality.ok, true);
  assert.doesNotMatch(result.stdout, new RegExp(root.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
});
