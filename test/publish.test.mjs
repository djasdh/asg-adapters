import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { findGatewayRoot, supportsIsolatedValidation, validatePackage } from '../factory/validation.mjs';
import { validationReport } from '../factory/check.mjs';

let gatewayRoot = null;
try {
  gatewayRoot = findGatewayRoot();
} catch {
  gatewayRoot = null;
}
const formalSkip = !gatewayRoot || !supportsIsolatedValidation();

function writeFixture(root) {
  const dir = join(root, '.out', 'beta');
  mkdirSync(dir, { recursive: true });
  const manifest = {
    id: 'beta',
    name: 'Beta 适配器',
    version: '0.1.0',
    api_version: 2,
    entry: 'index.mjs',
    provides: [],
    services: ['mcp'],
    objects: [
      {
        type: 'item',
        description: '示例条目',
        ref_syntax: 'beta@item=<id>',
        examples: ['beta@item=1'],
        schema: { type: 'object' },
      },
    ],
  };
  const gateway = [
    'search:',
    '  sources:',
    '    beta_item:',
    '      type: mcp',
    '      adapter_only: true',
    '      tool: get_item',
    '      transport: {type: stdio, command: npx, args: ["-y", "beta@1.0.0"]}',
    '      timeout_ms: 30000',
    'extensions:',
    '  beta:',
    '    mcp_sources: [beta_item]',
    '',
  ].join('\n');
  writeFileSync(join(dir, 'asg-extension.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  writeFileSync(join(dir, 'index.mjs'), 'export async function resolve() { return { type: "item", data: {} }; }\n');
  writeFileSync(join(dir, 'gateway.yaml'), gateway);
  writeFileSync(join(dir, 'generation.json'), `${JSON.stringify({ adapterId: 'beta', revision: 'abc' })}\n`);
  const validation = validatePackage(dir, 'beta', { validateExistingAdapter: false });
  assert.equal(validation.ok, true, JSON.stringify(validation.errors));
  writeFileSync(
    join(dir, 'verification.json'),
    `${JSON.stringify({
      adapterId: 'beta',
      version: validation.manifest.version,
      packageSha256: validation.packageSha256,
      status: 'passed',
      checks: [],
    })}\n`,
  );
  writeFileSync(join(dir, 'validation.json'), `${JSON.stringify(validationReport(validation), null, 2)}\n`);
}

function runPublish(cwd, ids, env = {}) {
  return execFileSync(process.execPath, [resolve('factory/publish.mjs')], {
    cwd,
    env: { ...process.env, TASKS: JSON.stringify(ids), ...env },
  });
}

function writeSeeds(cwd, ids) {
  mkdirSync(join(cwd, 'batches/001'), { recursive: true });
  writeFileSync(
    join(cwd, 'batches/001/seeds.jsonl'),
    ids.map((adapterId) => JSON.stringify({ adapterId })).join('\n'),
  );
}

test('单产物平铺时按 ID 收录；同轮缺失的任务不能共用一个产物', { skip: formalSkip }, (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'asg-test-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const ids = ['alpha', 'beta'];
  writeSeeds(cwd, ids);
  writeFixture(cwd);
  runPublish(cwd, ids);
  const result = JSON.parse(readFileSync(join(cwd, 'catalog/index.json')));
  assert.deepEqual(result.map((x) => x.adapterId), ['beta']);
  const adapter = JSON.parse(readFileSync(join(cwd, 'adapters/beta/adapter.json')));
  assert.equal(adapter.id, 'beta');
  assert.equal(adapter.gateway_min, '0.7.0');
  assert.equal(adapter.requires.commands[0], 'npx');
  assert.equal(result[0].packageSha256.length, 64);
  assert.equal(result[0].status, 'passed');
  assert.equal(result[0].capabilities[0].sourceId, 'beta');
  assert.equal(existsSync(join(cwd, 'adapters/beta/validation.json')), false);
  assert.match(readFileSync(join(cwd, 'catalog/README.md'), 'utf8'), /^# 已生成 1 个适配器/);
  const repo = JSON.parse(readFileSync(join(cwd, 'repository.json')));
  assert.equal(repo.schema_version, 1);
});

test('发布前预检同 ID/版本摘要冲突，不写任何包目录或索引', { skip: formalSkip }, (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'asg-conflict-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  writeSeeds(cwd, ['beta']);
  writeFixture(cwd);
  mkdirSync(join(cwd, 'catalog'), { recursive: true });
  const oldIndex = `${JSON.stringify([{ adapterId: 'beta', version: '0.1.0', packageSha256: '0'.repeat(64) }], null, 2)}\n`;
  writeFileSync(join(cwd, 'catalog/index.json'), oldIndex);
  assert.throws(() => runPublish(cwd, ['beta']));
  assert.equal(existsSync(join(cwd, 'adapters/beta')), false);
  assert.equal(readFileSync(join(cwd, 'catalog/index.json'), 'utf8'), oldIndex);
  assert.equal(existsSync(join(cwd, 'catalog/README.md')), false);
});

test('paused 生成保留 paused 且没有有效校验文件时不写包/不改索引', (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'asg-paused-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  writeSeeds(cwd, ['beta']);
  mkdirSync(join(cwd, '.out/beta'), { recursive: true });
  writeFileSync(join(cwd, '.out/beta/generation.json'), JSON.stringify({ adapterId: 'beta', reason: 'quota' }));
  writeFileSync(
    join(cwd, 'batches/001/progress.jsonl'),
    `${JSON.stringify({ adapterId: 'beta', state: 'paused', reason: 'quota' })}\n`,
  );
  runPublish(cwd, ['beta']);
  const progress = readFileSync(join(cwd, 'batches/001/progress.jsonl'), 'utf8');
  assert.match(progress, /"state":"paused"/);
  assert.match(progress, /"reason":"quota"/);
  assert.equal(existsSync(join(cwd, 'adapters/beta')), false);
  assert.equal(existsSync(join(cwd, 'catalog/index.json')), false);
});

test('缺少 validation.json 的产物标记失败但不写包或空索引', (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'asg-novalid-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  writeSeeds(cwd, ['beta']);
  const dir = join(cwd, '.out/beta');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'asg-extension.json'), '{}\n');
  writeFileSync(join(dir, 'index.mjs'), 'export {};\n');
  writeFileSync(join(dir, 'gateway.yaml'), 'search: {}\n');
  writeFileSync(join(dir, 'generation.json'), JSON.stringify({ adapterId: 'beta' }));
  runPublish(cwd, ['beta']);
  const progress = readFileSync(join(cwd, 'batches/001/progress.jsonl'), 'utf8');
  assert.match(progress, /"state":"failed"/);
  assert.equal(existsSync(join(cwd, 'adapters/beta')), false);
  assert.equal(existsSync(join(cwd, 'catalog/index.json')), false);
});
