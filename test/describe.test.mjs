import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync,
  rmSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const script = join(import.meta.dirname, '../factory/describe.mjs');
const sha256 = data => createHash('sha256').update(data).digest('hex');
const writeJson = (file, value) => writeFileSync(file, JSON.stringify(value, null, 2) + '\n');

function run(args) {
  return spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' });
}

function hashTree(root) {
  const result = {};
  const walk = dir => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else result[path.slice(root.length + 1)] = sha256(readFileSync(path));
    }
  };
  walk(root);
  return result;
}

function makeFixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'asg-describe-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const root = join(dir, 'source');
  mkdirSync(root);

  const alpha = join(root, 'alpha-demo');
  mkdirSync(join(alpha, 'delivery'), { recursive: true });
  const runtimeBytes = Buffer.from('fake-runtime-bytes-for-describe-test\n');
  const runtimeSha = sha256(runtimeBytes);
  writeFileSync(join(alpha, 'delivery/runtime-linux-x64.tar.gz'), runtimeBytes);
  const alphaIndex = `const SOURCE_KEY = 'search_tool';
export async function resolve(address, options, ctx) {
  const out = await ctx.mcp.call(SOURCE_KEY, { q: address });
  return { type: 'station', data: out };
}
export const engine = {
  id: 'gateway.search:alpha-demo',
  group: 'gateway.search',
  name: 'alpha-demo',
  displayName: '演示站点',
  description: '旧的搜索展示说明',
  capabilities: () => [{ category: 'general', requiresQuery: true, description: '通用网页搜索', examples: ['北京南'] }],
  runtime: {
    kind: 'search',
    async search(query) {
      return { ok: true, latencyMs: 0, results: [{ ref: 'alpha-demo@station=' + query, text: query }] };
    },
  },
};
export default { resolve, engine };
`;
  writeFileSync(join(alpha, 'delivery/index.mjs'), alphaIndex);
  writeFileSync(join(alpha, 'delivery/install.mjs'), '// install stub\n');
  const alphaManifest = {
    api_version: 2,
    id: 'alpha-demo',
    name: '旧名称',
    version: '0.1.0',
    description: '旧简介',
    entry: 'index.mjs',
    services: ['mcp'],
    provides: ['search'],
    search_engines: [{ id: 'gateway.search:alpha-demo', name: '演示站点' }],
    objects: [
      {
        type: 'station',
        ref_syntax: 'alpha-demo@station=<id>',
        examples: ['alpha-demo@station=VNP'],
        schema: { type: 'object' },
      },
      {
        type: 'ticket',
        ref_syntax: 'alpha-demo@ticket=<id>',
        examples: ['alpha-demo@ticket=1'],
        description: '旧车票说明',
        schema: { type: 'object' },
      },
    ],
  };
  writeJson(join(alpha, 'delivery/asg-extension.json'), alphaManifest);
  const alphaCaps = [
    {
      tool: 'object',
      sourceId: 'alpha-demo',
      capability: {
        type: 'station',
        searchable: false,
        refSyntax: 'alpha-demo@station=<id>',
        examples: ['alpha-demo@station=VNP'],
      },
    },
    {
      tool: 'object',
      sourceId: 'alpha-demo',
      capability: {
        type: 'ticket',
        searchable: false,
        description: '旧车票说明',
        refSyntax: 'alpha-demo@ticket=<id>',
        examples: ['alpha-demo@ticket=1'],
      },
    },
    {
      tool: 'search',
      sourceId: 'gateway.search:alpha-demo',
      capability: {
        category: 'general',
        requiresQuery: true,
        description: '通用网页搜索',
        examples: ['北京南'],
      },
    },
  ];
  const alphaDelivery = {
    id: 'alpha-demo',
    revision: 'a'.repeat(40),
    runtime: {
      file: 'runtime-linux-x64.tar.gz',
      sha256: runtimeSha,
      size: runtimeBytes.length,
      target: 'linux-x64',
    },
    sources: {
      search_tool: {
        type: 'mcp',
        adapter_only: true,
        tool: 'search_tool',
        transport: { type: 'stdio', runtime: 'upstream' },
      },
    },
    draft: {
      adapterId: 'alpha-demo',
      platforms: [],
      repo: 'demo/alpha-demo',
      domain: 'travel',
      status: 'untested',
      name: '旧名称',
      description: '旧简介',
      version: '0.1.0',
      gatewayMin: '0.7.0',
      objects: ['station', 'ticket'],
      capabilities: alphaCaps,
    },
    smoke: [{ id: 'station', kind: 'object', type: 'station', ref: 'alpha-demo@station=VNP' }],
  };
  writeJson(join(alpha, 'delivery/delivery.json'), alphaDelivery);
  writeJson(join(alpha, 'task.json'), {
    adapterId: 'alpha-demo',
    repo: 'demo/alpha-demo',
    domain: 'travel',
    tools: { pipeline: '/home/private/asg-adapters/factory/pipeline.mjs' },
  });
  writeJson(join(alpha, 'report.json'), {
    adapterId: 'alpha-demo',
    replay: { adapterId: 'alpha-demo', status: 'passed' },
    gateway: { capabilities: alphaCaps, ack: { loaded: true } },
  });
  writeFileSync(join(alpha, 'delivery/README.md'), `# 演示站点

## 简介
本地铁路查询演示，可查车站与车票。

## 凭据
- API_KEY=super-secret-value

## 观测与实验
- 见 observations/secret.json 与 /home/umr/private/file.json

## 能力
- 上游工具 \`search_tool\` 提供搜索。
`);

  const beta = join(root, 'beta-obj');
  mkdirSync(join(beta, 'delivery'), { recursive: true });
  const betaIndex = `export async function resolve(address) {
  return { type: 'note', data: { address } };
}
`;
  writeFileSync(join(beta, 'delivery/index.mjs'), betaIndex);
  writeFileSync(join(beta, 'delivery/install.mjs'), '// beta install stub\n');
  writeJson(join(beta, 'delivery/asg-extension.json'), {
    api_version: 2,
    id: 'beta-obj',
    name: 'Beta 旧名',
    version: '0.2.0',
    description: 'Beta 旧简介',
    entry: 'index.mjs',
    services: ['mcp'],
    provides: [],
    objects: [{ type: 'note', ref_syntax: 'beta-obj@note=<id>', examples: ['beta-obj@note=1'], schema: { type: 'object' } }],
  });
  const betaCaps = [{
    tool: 'object',
    sourceId: 'beta-obj',
    capability: { type: 'note', searchable: false, refSyntax: 'beta-obj@note=<id>', examples: ['beta-obj@note=1'] },
  }];
  writeJson(join(beta, 'delivery/delivery.json'), {
    id: 'beta-obj',
    revision: 'b'.repeat(40),
    sources: {},
    draft: {
      adapterId: 'beta-obj',
      platforms: [],
      repo: 'demo/beta-obj',
      domain: 'office',
      status: 'untested',
      name: 'Beta 旧名',
      description: 'Beta 旧简介',
      version: '0.2.0',
      gatewayMin: '0.7.0',
      objects: ['note'],
      capabilities: betaCaps,
    },
    smoke: [],
  });
  writeJson(join(beta, 'task.json'), { adapterId: 'beta-obj', repo: 'demo/beta-obj', domain: 'office' });
  writeJson(join(beta, 'report.json'), {
    adapterId: 'beta-obj',
    replay: { adapterId: 'beta-obj', status: 'passed' },
    gateway: { capabilities: betaCaps, ack: { loaded: true } },
  });
  writeFileSync(join(beta, 'delivery/README.md'), '# Beta\n\n## 简介\n读写便签的演示对象。\n');

  // 类似既有批次的辅助目录，不应被当成适配器。
  mkdirSync(join(root, 'live5'));
  writeFileSync(join(root, 'live5/result.json'), '{}\n');
  return { dir, root, alpha, beta, runtimeBytes, runtimeSha, alphaIndex, betaIndex, alphaCaps };
}

test('extract 每适配器一行、排序确定、去掉实验凭据与路径', t => {
  const { dir, root } = makeFixture(t);
  const out1 = join(dir, 'desc-1.jsonl');
  const out2 = join(dir, 'desc-2.jsonl');
  const first = run(['extract', root, '--out', out1]);
  assert.equal(first.status, 0, first.stderr);
  const second = run(['extract', root, '--out', out2]);
  assert.equal(second.status, 0, second.stderr);
  const bytes = readFileSync(out1);
  assert.deepEqual(bytes, readFileSync(out2));

  const rows = bytes.toString('utf8').trim().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(rows.map(row => row.adapterId), ['alpha-demo', 'beta-obj']);
  const alpha = rows[0];
  assert.equal(alpha.name, '旧名称');
  assert.equal(alpha.domain, 'travel');
  assert.equal(alpha.repo, 'demo/alpha-demo');
  assert.deepEqual(alpha.objects.map(object => object.type), ['station', 'ticket']);
  assert.deepEqual(alpha.objects[0].examples, ['alpha-demo@station=VNP']);
  assert.equal(alpha.objects[1].description, '旧车票说明');
  assert.equal(alpha.search[0].id, 'gateway.search:alpha-demo');
  assert.equal(alpha.search[0].capabilities[0].description, '通用网页搜索');
  assert.deepEqual(alpha.search[0].capabilities[0].examples, ['北京南']);
  assert.deepEqual(alpha.tools, [{ source: 'search_tool', tool: 'search_tool' }]);
  assert.match(alpha.readme, /本地铁路查询演示/);
  assert.match(alpha.readme, /search_tool/);
  assert.doesNotMatch(alpha.readme, /super-secret-value|API_KEY|observations\/|secret\.json|\/home\//);

  const beta = rows[1];
  assert.equal(beta.adapterId, 'beta-obj');
  assert.deepEqual(beta.search, []);
  assert.match(beta.readme, /读写便签/);
  const serialized = bytes.toString('utf8');
  assert.doesNotMatch(serialized, /super-secret-value|observations\/secret|\/home\/private|factory\/pipeline\.mjs/);
});

test('apply 只写新目录：更新对象与搜索元数据，保持 ID、引用、运行包 SHA 与旧包不变', async t => {
  const fixture = makeFixture(t);
  const { dir, root, alpha, runtimeBytes, runtimeSha } = fixture;
  const before = hashTree(root);
  const input = join(dir, 'apply-alpha.jsonl');
  writeFileSync(input, JSON.stringify({
    adapterId: 'alpha-demo',
    name: '演示铁路',
    description: '查询车站与车票的演示适配器',
    objects: {
      station: { description: '按电报码读取车站信息', aliases: ['车站', 'station'] },
    },
    search: { description: '按地点关键词搜索火车站', aliases: ['车站搜索', '找站'] },
  }) + '\n');
  const out = join(dir, 'applied');
  const result = run(['apply', root, '--input', input, '--out', out]);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(hashTree(root), before, '旧工作区必须保持不变');
  assert.deepEqual(readdirSync(out), ['alpha-demo']);

  const deliveryDir = join(out, 'alpha-demo/delivery');
  const manifest = JSON.parse(readFileSync(join(deliveryDir, 'asg-extension.json'), 'utf8'));
  assert.equal(manifest.id, 'alpha-demo');
  assert.equal(manifest.name, '演示铁路');
  assert.equal(manifest.description, '查询车站与车票的演示适配器');
  const station = manifest.objects.find(object => object.type === 'station');
  assert.equal(station.description, '按电报码读取车站信息');
  assert.deepEqual(station.aliases, ['车站', 'station']);
  assert.equal(station.ref_syntax, 'alpha-demo@station=<id>');
  assert.deepEqual(station.examples, ['alpha-demo@station=VNP']);
  const ticket = manifest.objects.find(object => object.type === 'ticket');
  assert.equal(ticket.description, '旧车票说明');
  assert.equal(manifest.search_engines[0].id, 'gateway.search:alpha-demo');
  assert.equal(manifest.search_engines[0].name, '演示站点');
  assert.equal(manifest.search_engines[0].description, undefined);
  assert.deepEqual(manifest.search_engines[0].discovery, {
    description: '按地点关键词搜索火车站',
    aliases: ['车站搜索', '找站'],
  });
  const outputIndex = readFileSync(join(deliveryDir, 'index.mjs'));
  assert.deepEqual(outputIndex, readFileSync(join(alpha, 'delivery/index.mjs')));
  assert.deepEqual(outputIndex, Buffer.from(fixture.alphaIndex, 'utf8'));
  assert.doesNotMatch(outputIndex.toString('utf8'), /data:text\/javascript;base64|__searchPatch|__originalEngine/);

  const delivery = JSON.parse(readFileSync(join(deliveryDir, 'delivery.json'), 'utf8'));
  assert.equal(delivery.id, 'alpha-demo');
  assert.deepEqual(delivery.runtime, {
    file: 'runtime-linux-x64.tar.gz', sha256: runtimeSha, size: runtimeBytes.length, target: 'linux-x64',
  });
  assert.equal(delivery.revision, 'a'.repeat(40));
  assert.deepEqual(delivery.sources, {
    search_tool: { type: 'mcp', adapter_only: true, tool: 'search_tool', transport: { type: 'stdio', runtime: 'upstream' } },
  });
  assert.equal(delivery.smoke[0].ref, 'alpha-demo@station=VNP');
  assert.equal(delivery.draft.name, '演示铁路');
  assert.equal(delivery.draft.description, '查询车站与车票的演示适配器');
  assert.deepEqual(delivery.draft.capabilities.find(cap => cap.tool === 'object' && cap.capability.type === 'station').capability.aliases, ['车站', 'station']);
  assert.deepEqual(delivery.draft.capabilities.find(cap => cap.tool === 'search').capability.aliases, ['车站搜索', '找站']);
  assert.deepEqual(readFileSync(join(deliveryDir, 'runtime-linux-x64.tar.gz')), runtimeBytes);
  assert.deepEqual(readFileSync(join(deliveryDir, 'install.mjs')), readFileSync(join(alpha, 'delivery/install.mjs')));
  assert.deepEqual(readFileSync(join(deliveryDir, 'README.md')), readFileSync(join(alpha, 'delivery/README.md')));

  // 报告必须明确是预期投影，不能伪装成旧网关的实测结果。
  const report = JSON.parse(readFileSync(join(out, 'alpha-demo/report.json'), 'utf8'));
  assert.equal(report.adapterId, 'alpha-demo');
  assert.equal(report.projection, true);
  assert.equal(report.expected, true);
  assert.equal(report.verified, false);
  assert.equal(report.verification.projection, true);
  assert.equal(report.verification.expected, true);
  assert.equal(report.verification.gatewayTested, false);
  assert.equal(report.gateway.projection, true);
  assert.equal(report.gateway.expected, true);
  assert.equal(report.gateway.verified, false);
  assert.equal(report.metadata.runtimeSha256, runtimeSha);
  assert.equal(report.metadata.runtimeUnchanged, true);
  assert.equal(report.replay, undefined);
  assert.equal(report.gateway.ack, undefined);
  assert.doesNotMatch(JSON.stringify(report), /"status":"passed"/);
  const projectedStation = report.gateway.capabilities.find(cap => cap.tool === 'object' && cap.capability.type === 'station');
  assert.equal(projectedStation.capability.description, '按电报码读取车站信息');
  assert.deepEqual(projectedStation.capability.aliases, ['车站', 'station']);
  assert.equal(projectedStation.capability.refSyntax, 'alpha-demo@station=<id>');
  assert.deepEqual(projectedStation.capability.examples, ['alpha-demo@station=VNP']);
  const projectedSearch = report.gateway.capabilities.find(cap => cap.tool === 'search');
  assert.equal(projectedSearch.sourceId, 'gateway.search:alpha-demo');
  assert.equal(projectedSearch.capability.category, 'general');
  assert.equal(projectedSearch.capability.description, '按地点关键词搜索火车站');
  assert.deepEqual(projectedSearch.capability.aliases, ['车站搜索', '找站']);
  assert.deepEqual(projectedSearch.capability.examples, ['北京南']);

  // 入口必须仍是原样单文件：补充的搜索发现元数据只在 manifest.discovery，不包装业务模块。
  const isolated = join(dir, 'isolated');
  mkdirSync(isolated);
  const isolatedEntry = join(isolated, 'index.mjs');
  writeFileSync(isolatedEntry, readFileSync(join(deliveryDir, 'index.mjs')));
  const mod = await import(pathToFileURL(isolatedEntry).href);
  assert.equal(typeof mod.resolve, 'function');
  assert.equal(mod.engine.id, 'gateway.search:alpha-demo');
  assert.equal(mod.engine.displayName, '演示站点');
  assert.equal(mod.engine.description, '旧的搜索展示说明');
  const capability = mod.engine.capabilities()[0];
  assert.equal(capability.description, '通用网页搜索');
  assert.equal(capability.aliases, undefined);
  assert.equal(capability.category, 'general');
  assert.equal(capability.requiresQuery, true);
  assert.deepEqual(capability.examples, ['北京南']);
  const defaultCapability = mod.default.engine.capabilities()[0];
  assert.equal(defaultCapability.description, '通用网页搜索');
  assert.equal(defaultCapability.aliases, undefined);
});

test('apply 拒绝多类别搜索源的单一 discovery 升级，且对象更新仍保留多类别语义', t => {
  const fixture = makeFixture(t);
  const { dir, root, alphaCaps } = fixture;
  const multiRoot = join(dir, 'multi-root');
  cpSync(root, multiRoot, { recursive: true });
  const multiCaps = [
    ...alphaCaps,
    {
      tool: 'search',
      sourceId: 'gateway.search:alpha-demo',
      capability: {
        category: 'news',
        requiresQuery: true,
        description: '铁路新闻搜索',
        examples: ['铁路新线'],
      },
    },
  ];
  const multiReportPath = join(multiRoot, 'alpha-demo/report.json');
  const multiReport = JSON.parse(readFileSync(multiReportPath, 'utf8'));
  multiReport.gateway.capabilities = multiCaps;
  writeJson(multiReportPath, multiReport);
  const multiDeliveryPath = join(multiRoot, 'alpha-demo/delivery/delivery.json');
  const multiDelivery = JSON.parse(readFileSync(multiDeliveryPath, 'utf8'));
  multiDelivery.draft.capabilities = multiCaps;
  writeJson(multiDeliveryPath, multiDelivery);

  const before = hashTree(multiRoot);
  const searchInput = join(dir, 'multi-search.jsonl');
  writeFileSync(searchInput, JSON.stringify({
    adapterId: 'alpha-demo',
    name: '多类别铁路',
    description: '同时查询车站与铁路新闻',
    objects: { station: { description: '按电报码读取车站信息', aliases: ['车站'] } },
    search: { description: '单一搜索说明', aliases: ['铁路搜索'] },
  }) + '\n');
  const rejectedOut = join(dir, 'multi-rejected');
  const rejected = run(['apply', multiRoot, '--input', searchInput, '--out', rejectedOut]);
  assert.notEqual(rejected.status, 0);
  assert.match(rejected.stderr, /声明多个类别.*拒绝.*discovery|拒绝用单一 discovery/);
  assert.equal(existsSync(rejectedOut), false);
  assert.deepEqual(hashTree(multiRoot), before);

  // 不带 search 的对象更新仍可投影多类别原始说明与类别，不写入歧义 discovery。
  const objectInput = join(dir, 'multi-object.jsonl');
  writeFileSync(objectInput, JSON.stringify({
    adapterId: 'alpha-demo',
    name: '多类别铁路',
    description: '同时查询车站与铁路新闻',
    objects: { station: { description: '按电报码读取车站信息', aliases: ['车站'] } },
  }) + '\n');
  const objectOut = join(dir, 'multi-object-out');
  const applied = run(['apply', multiRoot, '--input', objectInput, '--out', objectOut]);
  assert.equal(applied.status, 0, applied.stderr);
  const manifest = JSON.parse(readFileSync(join(objectOut, 'alpha-demo/delivery/asg-extension.json'), 'utf8'));
  assert.equal(manifest.search_engines[0].discovery, undefined);
  assert.deepEqual(readFileSync(join(objectOut, 'alpha-demo/delivery/index.mjs')),
    readFileSync(join(fixture.alpha, 'delivery/index.mjs')));
  const report = JSON.parse(readFileSync(join(objectOut, 'alpha-demo/report.json'), 'utf8'));
  const searchCaps = report.gateway.capabilities.filter(cap => cap.tool === 'search');
  assert.deepEqual(searchCaps.map(cap => cap.capability.category), ['general', 'news']);
  assert.deepEqual(searchCaps.map(cap => cap.capability.description), ['通用网页搜索', '铁路新闻搜索']);
  assert.equal(searchCaps[0].capability.aliases, undefined);
});

test('apply 只补部分适配器与对象；只改对象时不改入口代码', t => {
  const { dir, root, beta, betaIndex } = makeFixture(t);
  const before = hashTree(root);
  const input = join(dir, 'apply-beta.jsonl');
  writeFileSync(input, JSON.stringify({
    adapterId: 'beta-obj',
    name: 'Beta 便签',
    description: '读写便签对象',
    objects: { note: { description: '按便签编号读取便签内容', aliases: ['便签', 'note'] } },
  }) + '\n');
  const out = join(dir, 'applied-beta');
  const result = run(['apply', root, '--input', input, '--out', out]);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(hashTree(root), before);
  assert.deepEqual(readdirSync(out), ['beta-obj']);
  const delivery = join(out, 'beta-obj/delivery');
  assert.equal(readFileSync(join(delivery, 'index.mjs'), 'utf8'), betaIndex);
  const manifest = JSON.parse(readFileSync(join(delivery, 'asg-extension.json'), 'utf8'));
  assert.equal(manifest.name, 'Beta 便签');
  assert.equal(manifest.description, '读写便签对象');
  assert.equal(manifest.objects[0].description, '按便签编号读取便签内容');
  assert.deepEqual(manifest.objects[0].aliases, ['便签', 'note']);
  assert.equal(manifest.objects[0].ref_syntax, 'beta-obj@note=<id>');
  assert.deepEqual(manifest.objects[0].examples, ['beta-obj@note=1']);
  assert.equal(existsSync(join(delivery, 'runtime-linux-x64.tar.gz')), false);
  const report = JSON.parse(readFileSync(join(out, 'beta-obj/report.json'), 'utf8'));
  assert.equal(report.projection, true);
  assert.equal(report.verified, false);
  assert.equal(report.gateway.capabilities.length, 1);
  assert.equal(report.gateway.capabilities[0].tool, 'object');
  assert.deepEqual(report.gateway.capabilities[0].capability.aliases, ['便签', 'note']);
});

test('apply 严格拒绝未知 ID、未知对象、缺失搜索、空文件与覆盖旧输出', t => {
  const { dir, root, alpha } = makeFixture(t);
  const good = {
    adapterId: 'beta-obj',
    name: 'Beta 便签',
    description: '读写便签对象',
    objects: { note: { description: '读取便签', aliases: ['便签'] } },
  };
  const cases = [
    ['未知 ID', [{ ...good, adapterId: 'missing-adapter' }], /未知适配器 ID/],
    ['未知对象', [{ ...good, objects: { nonexistent: { description: '读取', aliases: ['别名'] } } }], /不存在对象类型/],
    ['无搜索能力却补搜索', [{ ...good, search: { description: '搜索', aliases: ['搜'] } }], /没有搜索能力/],
    ['重复适配器', [good, good], /重复适配器 ID/],
    ['空描述', [{ ...good, objects: { note: { description: '   ', aliases: ['便签'] } } }], /需要非空字符串/],
    ['空别名', [{ ...good, objects: { note: { description: '读取便签', aliases: [] } } }], /非空字符串数组/],
  ];
  for (const [index, [label, rows, pattern]] of cases.entries()) {
    const input = join(dir, `bad-${index}.jsonl`);
    writeFileSync(input, rows.map(row => JSON.stringify(row)).join('\n') + '\n');
    const out = join(dir, `bad-out-${index}`);
    const result = run(['apply', root, '--input', input, '--out', out]);
    assert.notEqual(result.status, 0, `${label} 应失败`);
    assert.match(result.stderr, pattern, label);
    assert.equal(existsSync(out), false, `${label} 不应留下输出`);
  }

  const emptyInput = join(dir, 'empty.jsonl');
  writeFileSync(emptyInput, '\n');
  const empty = run(['apply', root, '--input', emptyInput, '--out', join(dir, 'empty-out')]);
  assert.notEqual(empty.status, 0);
  assert.match(empty.stderr, /没有任何补充描述记录/);
  assert.equal(existsSync(join(dir, 'empty-out')), false);

  const missingInput = run(['apply', root, '--input', join(dir, 'nope.jsonl'), '--out', join(dir, 'nope-out')]);
  assert.notEqual(missingInput.status, 0);
  assert.match(missingInput.stderr, /输入文件无法读取/);

  const goodInput = join(dir, 'good.jsonl');
  writeFileSync(goodInput, JSON.stringify(good) + '\n');
  const inside = run(['apply', root, '--input', goodInput, '--out', join(root, 'nested')]);
  assert.notEqual(inside.status, 0);
  assert.match(inside.stderr, /不能位于旧工作区内/);

  const existing = join(dir, 'existing-out');
  mkdirSync(existing);
  writeFileSync(join(existing, 'keep.txt'), 'keep\n');
  const overwrite = run(['apply', root, '--input', goodInput, '--out', existing]);
  assert.notEqual(overwrite.status, 0);
  assert.match(overwrite.stderr, /输出目录已存在/);
  assert.equal(readFileSync(join(existing, 'keep.txt'), 'utf8'), 'keep\n');

  // 缺少必需交付文件或运行包 SHA 不匹配都不能当作成功。
  const brokenRoot = join(dir, 'broken');
  cpSync(root, brokenRoot, { recursive: true });
  rmSync(join(brokenRoot, 'beta-obj/delivery/index.mjs'));
  const missingTool = run(['apply', brokenRoot, '--input', goodInput, '--out', join(dir, 'broken-out')]);
  assert.notEqual(missingTool.status, 0);
  assert.match(missingTool.stderr, /缺少 delivery\/index\.mjs/);
  assert.equal(existsSync(join(dir, 'broken-out')), false);

  const badRuntimeRoot = join(dir, 'bad-runtime');
  cpSync(root, badRuntimeRoot, { recursive: true });
  writeFileSync(join(badRuntimeRoot, 'alpha-demo/delivery/runtime-linux-x64.tar.gz'), 'tampered');
  const alphaInput = join(dir, 'alpha-bad.jsonl');
  writeFileSync(alphaInput, JSON.stringify({
    adapterId: 'alpha-demo',
    name: '演示铁路',
    description: '查询车站',
    objects: { station: { description: '读取车站', aliases: ['车站'] } },
  }) + '\n');
  const badRuntime = run(['apply', badRuntimeRoot, '--input', alphaInput, '--out', join(dir, 'bad-runtime-out')]);
  assert.notEqual(badRuntime.status, 0);
  assert.match(badRuntime.stderr, /运行包 SHA/);
  assert.equal(existsSync(join(dir, 'bad-runtime-out')), false);
  assert.ok(existsSync(join(alpha, 'delivery/runtime-linux-x64.tar.gz')));
});
