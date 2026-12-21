import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { parse } from 'yaml';
import { rebuild } from '../factory/rebuild.mjs';
import { buildAdapterJson, deriveRequires, sha256Hex } from '../factory/repository.mjs';
import { findGatewayRoot, supportsIsolatedValidation } from '../factory/validation.mjs';

let gatewayRoot = null;
try {
  gatewayRoot = findGatewayRoot();
} catch {
  gatewayRoot = null;
}
const formalSkip = !gatewayRoot || !supportsIsolatedValidation();

function writePackage(root, id, { gateway, status, extra = {} }) {
  const dir = join(root, 'adapters', id);
  mkdirSync(dir, { recursive: true });
  const manifest = {
    id,
    name: `${id} 名称`,
    version: '0.1.0',
    api_version: 2,
    entry: 'index.mjs',
    provides: [],
    services: ['mcp'],
    objects: [
      {
        type: 'item',
        description: '条目',
        ref_syntax: `${id}@item=<id>`,
        examples: [`${id}@item=1`],
        schema: { type: 'object' },
      },
    ],
  };
  const files = {
    'asg-extension.json': `${JSON.stringify(manifest, null, 2)}\n`,
    'index.mjs': 'export async function resolve() { return { type: "item", data: {} }; }\n',
    'gateway.yaml': gateway,
    'README.md': `# ${id}\n原始说明\n`,
  };
  const adapter = buildAdapterJson({
    id,
    version: manifest.version,
    requires: deriveRequires(parse(gateway)),
    files: Object.fromEntries(
      ['asg-extension.json', 'index.mjs', 'gateway.yaml'].map((name) => [name, files[name]]),
    ),
  });
  files['verification.json'] = `${JSON.stringify(
    {
      adapterId: id,
      version: manifest.version,
      packageSha256: adapter.packageSha256,
      status,
      checks: [],
    },
    null,
    2,
  )}\n`;
  for (const [name, content] of Object.entries(files)) writeFileSync(join(dir, name), content);
  for (const [name, content] of Object.entries(extra)) writeFileSync(join(dir, name), content);
  return files;
}

test('存量重建只写合规包元数据/索引及不兼容报告并保留原文件', { skip: formalSkip }, async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'asg-rebuild-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const goodGateway = [
    'search:',
    '  sources:',
    '    demo_read:',
    '      type: mcp',
    '      adapter_only: true',
    '      tool: get_item',
    '      transport:',
    '        type: stdio',
    '        command: npx',
    '        args: ["-y", "demo@1.0.0"]',
    '        env: {DEMO_TOKEN: "env:DEMO_TOKEN"}',
    '      timeout_ms: 30000',
    'extensions:',
    '  demo-ok:',
    '    mcp_sources: [demo_read]',
    '',
  ].join('\n');
  const goodFiles = writePackage(root, 'demo-ok', { gateway: goodGateway, status: 'partial' });
  const badGateway = goodGateway.replace('  demo-ok:', '  wrong-key:');
  const badFiles = writePackage(root, 'demo-bad', { gateway: badGateway, status: 'failed' });
  mkdirSync(join(root, 'catalog'), { recursive: true });
  writeFileSync(
    join(root, 'catalog/index.json'),
    `${JSON.stringify(
      [
        {
          adapterId: 'demo-ok',
          platforms: ['demo'],
          domain: 'test',
          repo: 'owner/demo',
          url: 'https://example.invalid/demo',
          objects: ['item'],
          status: 'failed',
        },
        {
          adapterId: 'demo-bad',
          platforms: ['demo'],
          domain: 'test',
          objects: ['item'],
          status: 'failed',
        },
      ],
      null,
      2,
    )}\n`,
  );

  const report = await rebuild(root, { gatewayRoot, concurrency: 2 });
  assert.deepEqual({ total: report.total, published: report.published, excluded: report.excluded }, {
    total: 2,
    published: 1,
    excluded: 1,
  });
  assert.equal(report.reasons.GATEWAY_CONFIG_INVALID, 1);
  assert.equal(report.packages[0].adapterId, 'demo-bad');

  const repository = JSON.parse(readFileSync(join(root, 'repository.json'), 'utf8'));
  assert.equal(repository.schema_version, 1);
  assert.equal(repository.catalog, 'catalog/index.json');
  assert.ok(repository.name.length > 0);

  const index = JSON.parse(readFileSync(join(root, 'catalog/index.json'), 'utf8'));
  assert.equal(index.length, 1);
  const entry = index[0];
  assert.equal(entry.adapterId, 'demo-ok');
  assert.equal(entry.status, 'partial');
  assert.deepEqual(entry.platforms, ['demo']);
  assert.equal(entry.domain, 'test');
  assert.equal(entry.repo, 'owner/demo');
  assert.equal(entry.url, 'https://example.invalid/demo');
  assert.equal(entry.version, '0.1.0');
  assert.equal(entry.name, 'demo-ok 名称');
  assert.equal(entry.gatewayMin, '0.7.0');
  assert.deepEqual(entry.objects, ['item']);
  assert.deepEqual(entry.requires, { commands: ['npx'], credentials: ['DEMO_TOKEN'] });
  assert.equal(entry.capabilities.length, 1);
  assert.equal(entry.capabilities[0].tool, 'object');
  assert.equal(entry.capabilities[0].sourceId, 'demo-ok');
  assert.equal(entry.capabilities[0].capability.refSyntax, 'demo-ok@item=<id>');

  const adapterBytes = readFileSync(join(root, 'adapters/demo-ok/adapter.json'));
  assert.equal(entry.packageSha256, sha256Hex(adapterBytes));
  const adapter = JSON.parse(adapterBytes);
  assert.equal(adapter.gateway_min, '0.7.0');
  assert.equal(adapter.files['gateway.yaml'], sha256Hex(goodFiles['gateway.yaml']));
  assert.equal(adapter.requires.credentials[0], 'DEMO_TOKEN');

  for (const [name, content] of Object.entries(goodFiles)) {
    assert.equal(readFileSync(join(root, 'adapters/demo-ok', name), 'utf8'), content);
  }
  assert.deepEqual(readdirSync(join(root, 'adapters/demo-ok')).sort(), [
    'README.md',
    'adapter.json',
    'asg-extension.json',
    'gateway.yaml',
    'index.mjs',
    'verification.json',
  ]);
  for (const [name, content] of Object.entries(badFiles)) {
    assert.equal(readFileSync(join(root, 'adapters/demo-bad', name), 'utf8'), content);
  }
  assert.equal(existsSync(join(root, 'adapters/demo-bad/adapter.json')), false);

  const readme = readFileSync(join(root, 'catalog/README.md'), 'utf8');
  assert.match(readme, /^# 已生成 1 个适配器/);
  assert.match(readme, /\[demo-ok\]/);
  assert.doesNotMatch(readme, /demo-bad/);
  const second = await rebuild(root, { gatewayRoot, concurrency: 2 });
  assert.deepEqual(second, report);
  assert.equal(readFileSync(join(root, 'adapters/demo-ok/adapter.json'), 'utf8'), adapterBytes.toString('utf8'));
});

test('同 ID/版本摘要变化在写入前拒绝且保留旧索引', { skip: formalSkip }, async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'asg-conflict-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const gateway = [
    'search:',
    '  sources:',
    '    demo_read:',
    '      type: mcp',
    '      adapter_only: true',
    '      tool: get_item',
    '      transport: {type: stdio, command: npx, args: ["-y", "demo@1.0.0"]}',
    'extensions:',
    '  demo-ok:',
    '    mcp_sources: [demo_read]',
    '',
  ].join('\n');
  writePackage(root, 'demo-ok', { gateway, status: 'passed' });
  mkdirSync(join(root, 'catalog'), { recursive: true });
  const oldIndex = `${JSON.stringify([{ adapterId: 'demo-ok', version: '0.1.0', packageSha256: '0'.repeat(64) }], null, 2)}\n`;
  writeFileSync(join(root, 'catalog/index.json'), oldIndex);
  await assert.rejects(() => rebuild(root, { gatewayRoot, concurrency: 1 }), /同 ID\/版本内容变化冲突/);
  assert.equal(existsSync(join(root, 'adapters/demo-ok/adapter.json')), false);
  assert.equal(readFileSync(join(root, 'catalog/index.json'), 'utf8'), oldIndex);
  assert.equal(existsSync(join(root, 'catalog/incompatible.json')), false);
  assert.equal(existsSync(join(root, 'repository.json')), false);
});
