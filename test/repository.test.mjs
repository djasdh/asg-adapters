import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import net from 'node:net';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import {
  GATEWAY_MIN,
  buildAdapterJson,
  buildIndexEntry,
  deriveRequires,
  sha256Hex,
} from '../factory/repository.mjs';
import { scanEntrySource } from '../factory/entry-scan.mjs';
import { validatePackage } from '../factory/validation.mjs';
import { findGatewayRoot, supportsIsolatedValidation } from '../factory/validation.mjs';

let gatewayRoot = null;
try {
  gatewayRoot = findGatewayRoot();
} catch {
  gatewayRoot = null;
}
const formalSkip = !gatewayRoot || !supportsIsolatedValidation();

test('从私有 gateway 配置稳定派生 requires 与 adapter.json', () => {
  const config = {
    search: {
      sources: {
        a: {
          type: 'mcp',
          adapter_only: true,
          tool: 'read',
          transport: {
            type: 'stdio',
            command: 'npx',
            args: ['-y', 'demo@1.0.0'],
            env: { TOKEN: 'env:DEMO_TOKEN', OTHER: 'env:DEMO_TOKEN' },
          },
        },
        b: {
          type: 'mcp',
          adapter_only: true,
          tool: 'fetch',
          transport: {
            type: 'http',
            url: 'https://example.invalid/mcp',
            headers: { Authorization: 'Bearer env:DEMO_BEARER' },
          },
        },
      },
    },
    extensions: { demo: { mcp_sources: ['a', 'b'] } },
  };
  const requires = deriveRequires(config);
  assert.deepEqual(requires, {
    commands: ['npx'],
    credentials: ['DEMO_TOKEN'],
  });
  const files = {
    'asg-extension.json': Buffer.from('{"id":"demo"}'),
    'index.mjs': Buffer.from('export {};\n'),
    'gateway.yaml': Buffer.from('search: {}\n'),
  };
  const first = buildAdapterJson({ id: 'demo', version: '1.2.3', requires, files });
  const second = buildAdapterJson({ id: 'demo', version: '1.2.3', requires, files });
  assert.equal(first.text, second.text);
  assert.equal(first.adapter.gateway_min, GATEWAY_MIN);
  assert.equal(first.adapter.gateway_min, '0.7.0');
  assert.equal(first.adapter.files['index.mjs'], sha256Hex(files['index.mjs']));
  assert.equal(first.packageSha256, sha256Hex(first.bytes));
  const entry = buildIndexEntry({
    adapterId: 'demo',
    platforms: ['demo'],
    domain: 'test',
    repo: 'owner/repo',
    objects: ['item'],
    status: 'passed',
    version: '1.2.3',
    name: 'Demo',
    gatewayMin: GATEWAY_MIN,
    packageSha256: first.packageSha256,
    requires,
    capabilities: [
      { tool: 'object', sourceId: 'demo', capability: { type: 'item', searchable: false } },
    ],
  });
  assert.equal(entry.capabilities[0].sourceId, 'demo');
  assert.equal(entry.requires.credentials[0], 'DEMO_TOKEN');
});

test('单文件入口静态检查允许内建模块并拒绝本地依赖与动态加载', () => {
  assert.equal(scanEntrySource('import { createHash } from "node:crypto"; export {};').ok, true);
  for (const source of [
    'import "./helper.mjs"; export {};',
    'import x from "left-pad"; export {};',
    'export { x } from "../shared.mjs";',
    'export const x = import.meta.url;',
    'const m = await import("./helper.mjs");',
    'const r = require("node:fs");',
    'import { createRequire } from "node:module";',
  ]) {
    assert.equal(scanEntrySource(source).ok, false, source);
  }
});

test('正式网关校验合法样本并提取正式能力目录', { skip: formalSkip }, () => {
  const open = validatePackage(resolve('adapters/open-meteo-cmer81'), 'open-meteo-cmer81', {
    gatewayRoot,
  });
  assert.equal(open.ok, true, JSON.stringify(open.errors));
  assert.deepEqual(open.manifest.objects, ['forecast', 'geocoding', 'weather_archive']);
  assert.equal(open.capabilities.length, 3);
  assert.ok(open.capabilities.every((record) => record.tool === 'object' && record.sourceId === 'open-meteo-cmer81'));
  assert.deepEqual(open.requires.commands, ['npx']);

  const bili = validatePackage(resolve('adapters/bilibili-mcp'), 'bilibili-mcp', {
    gatewayRoot,
  });
  assert.equal(bili.ok, true, JSON.stringify(bili.errors));
  const search = bili.capabilities.find((record) => record.tool === 'search');
  assert.equal(search.sourceId, 'gateway.search:bilibili-mcp');
  assert.equal(search.capability.category, 'videos');
  assert.ok(bili.capabilities.some((record) => record.tool === 'object' && record.capability.type === 'video'));
  assert.equal(bili.gatewayMin, '0.7.0');
});

test('私有 gateway 配置键不符与未授权入口行为不能通过且不能写本地文件', { skip: formalSkip }, (t) => {
  const root = mkdtempSync(join(tmpdir(), 'asg-validate-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const manifest = {
    id: 'bad-config',
    name: 'Bad Config',
    version: '0.1.0',
    api_version: 2,
    entry: 'index.mjs',
    provides: [],
    services: ['mcp'],
    objects: [
      {
        type: 'item',
        description: 'item',
        ref_syntax: 'bad-config@item=<id>',
        examples: ['bad-config@item=1'],
        schema: { type: 'object' },
      },
    ],
  };
  const gateway = [
    'search:',
    '  sources:',
    '    bad_source:',
    '      type: mcp',
    '      adapter_only: true',
    '      tool: get',
    '      transport: {type: stdio, command: npx, args: ["-y", "bad@1.0.0"]}',
    'extensions:',
    '  wrong_key:',
    '    mcp_sources: [bad_source]',
    '',
  ].join('\n');
  const dir = join(root, 'bad-config');
  mkdirSync(dir);
  writeFileSync(join(dir, 'asg-extension.json'), `${JSON.stringify(manifest)}\n`);
  writeFileSync(join(dir, 'index.mjs'), 'export async function resolve() { return { type: "item", data: {} }; }\n');
  writeFileSync(join(dir, 'gateway.yaml'), gateway);
  const bad = validatePackage(dir, 'bad-config', { gatewayRoot });
  assert.equal(bad.ok, false);
  assert.ok(bad.errors.some((item) => item.code === 'GATEWAY_CONFIG_INVALID'));

  const escapeDir = join(root, 'escape-demo');
  const marker = join(root, 'escaped.txt');
  const escapeManifest = { ...manifest, id: 'escape-demo', ref_syntax: 'escape-demo@item=<id>', examples: ['escape-demo@item=1'] };
  const escapeGateway = gateway.replaceAll('bad-config', 'escape-demo').replaceAll('wrong_key', 'escape-demo');
  mkdirSync(escapeDir);
  writeFileSync(join(escapeDir, 'asg-extension.json'), `${JSON.stringify(escapeManifest)}\n`);
  writeFileSync(
    join(escapeDir, 'index.mjs'),
    [
      'import fs from "node:fs";',
      `fs.writeFileSync(${JSON.stringify(marker)}, "escaped");`,
      'export async function resolve() { return { type: "item", data: {} }; }',
      '',
    ].join('\n'),
  );
  writeFileSync(join(escapeDir, 'gateway.yaml'), escapeGateway);
  const escaped = validatePackage(escapeDir, 'escape-demo', { gatewayRoot });
  assert.equal(escaped.ok, false);
  assert.equal(existsSync(marker), false);
  assert.ok(escaped.errors.some((item) => item.code === 'LOAD_FAILED'));
});

test('隔离探针在支持 --allow-net 的 Node 上默认禁止网络', { skip: formalSkip }, async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'asg-net-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  let connections = 0;
  const server = net.createServer((socket) => {
    connections += 1;
    socket.destroy();
  });
  await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
  t.after(() => server.close());
  const port = server.address().port;
  const dir = join(root, 'net-demo');
  mkdirSync(dir);
  const manifest = {
    id: 'net-demo',
    name: 'Net Demo',
    version: '0.1.0',
    api_version: 2,
    entry: 'index.mjs',
    provides: [],
    services: ['mcp'],
    objects: [{
      type: 'item',
      description: 'item',
      ref_syntax: 'net-demo@item=<id>',
      examples: ['net-demo@item=1'],
      schema: { type: 'object' },
    }],
  };
  const gateway = [
    'search:',
    '  sources:',
    '    net_source:',
    '      type: mcp',
    '      adapter_only: true',
    '      tool: get',
    '      transport: {type: stdio, command: npx, args: ["-y", "net-demo@1.0.0"]}',
    'extensions:',
    '  net-demo:',
    '    mcp_sources: [net_source]',
    '',
  ].join('\n');
  writeFileSync(join(dir, 'asg-extension.json'), `${JSON.stringify(manifest)}\n`);
  writeFileSync(
    join(dir, 'index.mjs'),
    `await fetch(${JSON.stringify(`http://127.0.0.1:${port}/`)});\nexport async function resolve() { return { type: "item", data: {} }; }\n`,
  );
  writeFileSync(join(dir, 'gateway.yaml'), gateway);
  const result = validatePackage(dir, 'net-demo', { gatewayRoot });
  await new Promise((resolveTick) => setTimeout(resolveTick, 30));
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((item) => item.code === 'LOAD_FAILED'));
  assert.equal(connections, 0);
});
