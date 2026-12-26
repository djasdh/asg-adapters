import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { isDeepStrictEqual } from 'node:util';

import { validateGraphs, verifyBusiness } from '../factory/dag.mjs';

const ADAPTER = 'demo-adapter';

function depNode(id, kind, dependsOn = []) {
  return { id, kind, dependsOn };
}

function objectNode(id, type, ref, dependsOn = [], evidence = []) {
  return { id, kind: 'object', type, ref, dependsOn, evidence };
}

function searchNode(id, type, query, dependsOn = [], evidence = []) {
  return { id, kind: 'search', type, query, dependsOn, evidence };
}

function throwsCode(fn, code) {
  assert.throws(fn, (error) => {
    assert.equal(error?.code, code);
    return true;
  });
}

function standardManifest() {
  return {
    id: ADAPTER,
    name: 'Demo',
    version: '1.0.0',
    api_version: 2,
    provides: ['search', 'fetch'],
    entry: 'index.mjs',
    objects: [
      { type: 'item', schema: { type: 'object' } },
      { type: 'note', schema: { type: 'object' } },
    ],
  };
}

function singleManifest(types = ['item']) {
  return {
    id: ADAPTER,
    name: 'Demo',
    version: '1.0.0',
    api_version: 2,
    provides: ['search', 'fetch'],
    entry: 'index.mjs',
    objects: types.map((type) => ({ type, schema: { type: 'object' } })),
  };
}

function standardBusiness() {
  return {
    nodes: [
      objectNode('item', 'item', `${ADAPTER}@item=1`, [], ['exp-item']),
      objectNode('note', 'note', `${ADAPTER}@note=2`, ['item'], ['exp-note']),
      searchNode('search', 'item', 'find item', ['item'], ['exp-search']),
    ],
  };
}

function singleBusiness(overrides = {}) {
  const node = {
    id: 'item',
    kind: 'object',
    type: 'item',
    ref: `${ADAPTER}@item=1`,
    dependsOn: [],
    evidence: ['exp-item'],
    ...overrides,
  };
  return { nodes: [node] };
}

function itemExperiment() {
  return {
    id: 'exp-item',
    node: 'item',
    op: 'resolve',
    ref: `${ADAPTER}@item=1`,
    mocks: [
      {
        source: 'api.getItem',
        args: { id: '1' },
        result: { id: '1', title: 'One' },
      },
    ],
    expect: {
      calls: [{ source: 'api.getItem', args: { id: '1' } }],
      markers: [
        { path: 'type', equals: 'item' },
        { path: 'data.id', equals: '1' },
        { path: 'data.title', contains: 'On' },
      ],
    },
    perturbations: [
      {
        name: 'id-change',
        set: { 'mocks.0.result.id': '7' },
        expect: {
          markers: [{ path: 'data.id', equals: '7' }],
          calls: [{ source: 'api.getItem', args: { id: '1' } }],
        },
      },
    ],
  };
}

function standardExperiments() {
  return {
    'exp-item': itemExperiment(),
    'exp-note': {
      id: 'exp-note',
      node: 'note',
      op: 'resolve',
      ref: `${ADAPTER}@note=2`,
      mocks: [
        {
          source: 'api.getNote',
          args: { id: '2' },
          result: { id: '2', body: 'Note body' },
        },
      ],
      expect: {
        calls: [{ source: 'api.getNote', args: { id: '2' } }],
        markers: [
          { path: 'type', equals: 'note' },
          { path: 'data.id', equals: '2' },
          { path: 'data.body', contains: 'Note' },
        ],
      },
    },
    'exp-search': {
      id: 'exp-search',
      node: 'search',
      op: 'search',
      query: 'find item',
      mocks: [
        {
          source: 'api.search',
          args: { q: 'find item' },
          result: {
            results: [{ ref: `${ADAPTER}@item=1`, text: 'One' }],
          },
        },
      ],
      expect: {
        calls: [{ source: 'api.search', args: { q: 'find item' } }],
        markers: [
          { path: 'ok', equals: true },
          { path: 'results[0].ref', equals: `${ADAPTER}@item=1` },
          { path: 'results[0].text', contains: 'One' },
        ],
      },
    },
  };
}

async function createWorkspace(t, options = {}) {
  const {
    manifest = standardManifest(),
    business = standardBusiness(),
    experiments = standardExperiments(),
  } = options;
  const cwd = await mkdtemp(join(tmpdir(), 'asg-dag-'));
  t.after(async () => {
    await rm(cwd, { recursive: true, force: true });
  });
  await mkdir(join(cwd, 'adapter'), { recursive: true });
  await mkdir(join(cwd, 'experiments'), { recursive: true });
  if (manifest !== null) {
    await writeFile(
      join(cwd, 'adapter', 'asg-extension.json'),
      typeof manifest === 'string' ? manifest : JSON.stringify(manifest, null, 2),
    );
  }
  if (business !== null) {
    await writeFile(
      join(cwd, 'business.dag.json'),
      typeof business === 'string' ? business : JSON.stringify(business, null, 2),
    );
  }
  for (const [id, content] of Object.entries(experiments)) {
    if (content === null) continue;
    await writeFile(
      join(cwd, 'experiments', `${id}.json`),
      typeof content === 'string' ? content : JSON.stringify(content, null, 2),
    );
  }
  return cwd;
}

function makeAdapterProbe(options = {}) {
  const log = [];
  async function probe(request, cwd) {
    log.push({ request, cwd });
    if (request.op === 'resolve') {
      const address = request.ref.slice(request.ref.indexOf('@') + 1);
      const eq = address.indexOf('=');
      const nodeType = address.slice(0, eq);
      const id = address.slice(eq + 1);
      const source = nodeType === 'item' ? 'api.getItem' : 'api.getNote';
      const args = { id };
      const mock = (request.mocks ?? []).find(
        (entry) => entry.source === source && isDeepStrictEqual(entry.args, args),
      );
      const calls = [{ source, args: options.misreportCalls ? { id: `${id}x` } : args }];
      if (!mock) {
        return { error: { code: 'OBJECT_RESOLVE_FAILED', message: 'no mock' }, calls };
      }
      if (mock.result && typeof mock.result === 'object' && mock.result.error) {
        return { error: structuredClone(mock.result.error), calls };
      }
      if (options.omitData) {
        return { value: { type: options.wrongType ?? nodeType }, calls };
      }
      const data = options.fixedId
        ? { id: '1', title: 'One', body: 'Note body' }
        : structuredClone(mock.result);
      const value = {
        type: options.wrongType ?? nodeType,
        data,
      };
      if (options.links !== undefined) value.links = structuredClone(options.links);
      return { value, calls };
    }
    if (request.op === 'search') {
      const source = 'api.search';
      const args = { q: request.query };
      const calls = [{ source, args }];
      const mock = (request.mocks ?? []).find(
        (entry) => entry.source === source && isDeepStrictEqual(entry.args, args),
      );
      if (!mock) {
        return { error: { code: 'SEARCH_FAILED', message: 'no mock' }, calls };
      }
      if (mock.result && typeof mock.result === 'object' && mock.result.error) {
        return { error: structuredClone(mock.result.error), calls };
      }
      if (options.searchOmitOk) {
        return { value: { results: structuredClone(mock.result.results) }, calls };
      }
      return { value: { ok: true, results: structuredClone(mock.result.results) }, calls };
    }
    return { error: { code: 'INVALID_OP', message: 'unknown op' }, calls: [] };
  }
  return { probe, log };
}

test('validateGraphs: 纯远端依赖返回拓扑序与 fullyRemote=true', () => {
  const result = validateGraphs({
    adapterId: ADAPTER,
    deployment: { fullyRemote: true },
    dependency: {
      nodes: [
        depNode('c', 'remote', ['b']),
        depNode('a', 'remote'),
        depNode('b', 'remote', ['a']),
      ],
    },
    business: {
      nodes: [
        searchNode('second', 'item', 'q', ['first'], ['exp-1']),
        objectNode('first', 'item', `${ADAPTER}@item=1`, [], ['exp-0']),
      ],
    },
  });
  assert.deepEqual(result, {
    fullyRemote: true,
    dependencyOrder: ['a', 'b', 'c'],
    businessOrder: ['first', 'second'],
  });
});

test('validateGraphs: fullyRemote=false 允许本地/外部/资产/构建依赖', () => {
  const result = validateGraphs({
    adapterId: ADAPTER,
    deployment: { fullyRemote: false },
    dependency: {
      nodes: [
        depNode('remote', 'remote'),
        depNode('local', 'local', ['remote']),
        depNode('external', 'external', ['local']),
        depNode('asset', 'asset', ['external']),
        depNode('build', 'build', ['asset']),
      ],
    },
    business: {
      nodes: [objectNode('item', 'item', `${ADAPTER}@item=1`, [], [])],
    },
  });
  assert.equal(result.fullyRemote, false);
  assert.deepEqual(result.dependencyOrder, ['remote', 'local', 'external', 'asset', 'build']);
  assert.deepEqual(result.businessOrder, ['item']);
});

test('validateGraphs: 纯远端不能包含 local/external/asset/build，null 未决不能发布', () => {
  for (const kind of ['local', 'external', 'asset', 'build']) {
    throwsCode(() => validateGraphs({
      adapterId: ADAPTER,
      deployment: { fullyRemote: true },
      dependency: { nodes: [depNode('dep', kind)] },
      business: { nodes: [] },
    }), 'NOT_FULLY_REMOTE');
  }
  for (const fullyRemote of [null]) {
    throwsCode(() => validateGraphs({
      adapterId: ADAPTER,
      deployment: { fullyRemote },
      dependency: { nodes: [] },
      business: { nodes: [] },
    }), 'DEPLOYMENT_UNDECIDED');
  }
  throwsCode(() => validateGraphs({
    adapterId: ADAPTER,
    deployment: { fullyRemote: 'yes' },
    dependency: { nodes: [] },
    business: { nodes: [] },
  }), 'DEPLOYMENT_INVALID');
  throwsCode(() => validateGraphs({
    adapterId: ADAPTER,
    deployment: {},
    dependency: { nodes: [] },
    business: { nodes: [] },
  }), 'DEPLOYMENT_INVALID');
});

test('validateGraphs: 凭据不是依赖节点，非法 kind 被拒绝', () => {
  throwsCode(() => validateGraphs({
    adapterId: ADAPTER,
    deployment: { fullyRemote: false },
    dependency: { nodes: [depNode('creds', 'credential')] },
    business: { nodes: [] },
  }), 'INVALID_DEPENDENCY_KIND');
});

test('validateGraphs: 环、缺失依赖、重复 ID、缺失 dependsOn 报错', () => {
  throwsCode(() => validateGraphs({
    adapterId: ADAPTER,
    deployment: { fullyRemote: false },
    dependency: { nodes: [depNode('a', 'remote', ['b']), depNode('b', 'remote', ['a'])] },
    business: { nodes: [] },
  }), 'CYCLE');
  throwsCode(() => validateGraphs({
    adapterId: ADAPTER,
    deployment: { fullyRemote: false },
    dependency: { nodes: [] },
    business: {
      nodes: [
        objectNode('a', 'item', `${ADAPTER}@item=1`, ['c']),
        searchNode('b', 'item', 'q', ['a']),
        searchNode('c', 'item', 'r', ['b']),
      ],
    },
  }), 'CYCLE');
  throwsCode(() => validateGraphs({
    adapterId: ADAPTER,
    deployment: { fullyRemote: false },
    dependency: { nodes: [depNode('a', 'remote', ['missing'])] },
    business: { nodes: [] },
  }), 'MISSING_DEPENDENCY');
  throwsCode(() => validateGraphs({
    adapterId: ADAPTER,
    deployment: { fullyRemote: false },
    dependency: { nodes: [depNode('a', 'remote'), depNode('a', 'remote')] },
    business: { nodes: [] },
  }), 'DUPLICATE_NODE_ID');
  throwsCode(() => validateGraphs({
    adapterId: ADAPTER,
    deployment: { fullyRemote: false },
    dependency: { nodes: [{ id: 'a', kind: 'remote' }] },
    business: { nodes: [] },
  }), 'NODE_INVALID');
  throwsCode(() => validateGraphs({
    adapterId: ADAPTER,
    deployment: { fullyRemote: false },
    dependency: { nodes: [] },
    business: { nodes: [{ id: 'a', kind: 'object', type: 'item', ref: `${ADAPTER}@x`, evidence: [] }] },
  }), 'NODE_INVALID');
});

test('validateGraphs: business 字段、引用归属与 evidence 格式校验', () => {
  const base = {
    adapterId: ADAPTER,
    deployment: { fullyRemote: false },
    dependency: { nodes: [] },
  };
  throwsCode(() => validateGraphs({
    ...base,
    business: { nodes: [objectNode('a', 'item', 'other-adapter@item=1')] },
  }), 'REF_OWNER_MISMATCH');
  throwsCode(() => validateGraphs({
    ...base,
    business: { nodes: [objectNode('a', 'item', `${ADAPTER}@`)] },
  }), 'INVALID_REF');
  throwsCode(() => validateGraphs({
    ...base,
    business: { nodes: [{ id: 'a', kind: 'search', type: 'item', dependsOn: [] }] },
  }), 'NODE_INVALID');
  throwsCode(() => validateGraphs({
    ...base,
    business: { nodes: [{ id: 'a', kind: 'object', type: '', ref: `${ADAPTER}@x`, dependsOn: [] }] },
  }), 'NODE_INVALID');
  throwsCode(() => validateGraphs({
    ...base,
    business: { nodes: [{ id: 'a', kind: 'other', type: 'item', ref: `${ADAPTER}@x`, dependsOn: [] }] },
  }), 'INVALID_BUSINESS_KIND');
  throwsCode(() => validateGraphs({
    ...base,
    business: { nodes: [objectNode('a', 'item', `${ADAPTER}@x`, [], ['../evil'])] },
  }), 'INVALID_EVIDENCE_ID');
  throwsCode(() => validateGraphs({
    ...base,
    adapterId: 'web',
    business: { nodes: [] },
  }), 'INVALID_ADAPTER_ID');
});

test('verifyBusiness: 未标来源的手写样本完整回放仍是 unknown，按依赖顺序传入 ref/query/mocks 与 cwd', async (t) => {
  const cwd = await createWorkspace(t);
  const { probe, log } = makeAdapterProbe();
  const result = await verifyBusiness(cwd, ADAPTER, probe);
  assert.equal(result.status, 'unknown');
  assert.deepEqual(result.issues, []);
  assert.deepEqual(result.unknown.map(item => item.code), Array(3).fill('OBSERVATION_UNVERIFIED'));
  assert.deepEqual(result.types.manifest, ['item', 'note']);
  assert.deepEqual(new Set(result.types.business), new Set(['item', 'note']));
  assert.deepEqual(result.businessOrder, ['item', 'note', 'search']);
  assert.ok(result.nodes.every((node) => node.status === 'unknown'));
  assert.equal(result.nodes.find((node) => node.id === 'item').evidence[0].perturbations, 1);
  assert.equal(log.length, 4);
  assert.ok(log.every((entry) => entry.cwd === cwd));
  assert.deepEqual(log.map((entry) => entry.request.op), ['resolve', 'resolve', 'resolve', 'search']);
  assert.equal(log[0].request.ref, `${ADAPTER}@item=1`);
  assert.equal(log[0].request.mocks[0].source, 'api.getItem');
  assert.equal(log[0].request.mocks[0].result.id, '1');
  assert.equal(log[1].request.mocks[0].result.id, '7');
  assert.equal(log[2].request.ref, `${ADAPTER}@note=2`);
  assert.equal(log[3].request.query, 'find item');
  assert.equal(log[3].request.ref, undefined);
});

test('verifyBusiness: 缺失 evidence、缺失实验文件、模拟实验均为 unknown', async (t) => {
  {
    const cwd = await createWorkspace(t, {
      manifest: singleManifest(['item']),
      business: singleBusiness({ evidence: [] }),
      experiments: {},
    });
    const { probe, log } = makeAdapterProbe();
    const result = await verifyBusiness(cwd, ADAPTER, probe);
    assert.equal(result.status, 'unknown');
    assert.equal(log.length, 0);
    assert.ok(result.unknown.some((item) => item.code === 'EVIDENCE_MISSING'));
  }
  {
    const cwd = await createWorkspace(t, {
      manifest: singleManifest(['item']),
      business: singleBusiness({ evidence: ['exp-missing'] }),
      experiments: {},
    });
    const { probe, log } = makeAdapterProbe();
    const result = await verifyBusiness(cwd, ADAPTER, probe);
    assert.equal(result.status, 'unknown');
    assert.equal(log.length, 0);
    assert.ok(result.unknown.some((item) => item.code === 'EXPERIMENT_MISSING'));
  }
  {
    const cwd = await createWorkspace(t, {
      manifest: singleManifest(['item']),
      business: singleBusiness({ evidence: ['exp-item'] }),
      experiments: { 'exp-item': { ...itemExperiment(), simulated: true } },
    });
    const { probe, log } = makeAdapterProbe();
    const result = await verifyBusiness(cwd, ADAPTER, probe);
    assert.equal(result.status, 'unknown');
    assert.equal(log.length, 2);
    assert.ok(result.unknown.some((item) => item.code === 'EXPERIMENT_SIMULATED'));
  }
});

test('verifyBusiness: 自报 observed 或 simulated:false 不能证明已采集，模拟反例仍失败', async t => {
  const exp = { ...itemExperiment(), simulated: false, observed: { tool: 'getItem', index: 0, markers: [] } };
  const cwd = await createWorkspace(t, {
    manifest: singleManifest(),
    business: singleBusiness({ observation: { source: 'api.getItem', tool: 'getItem', sha256: '0'.repeat(64) } }),
    experiments: { 'exp-item': exp },
  });
  const report = await verifyBusiness(cwd, ADAPTER, makeAdapterProbe().probe);
  assert.equal(report.status, 'unknown');
  assert.equal(report.unknown[0].code, 'OBSERVATION_UNVERIFIED');
  exp.simulated = true;
  await writeFile(join(cwd, 'experiments/exp-item.json'), JSON.stringify(exp));
  const failed = await verifyBusiness(cwd, ADAPTER, makeAdapterProbe({fixedId: true}).probe);
  assert.equal(failed.status, 'failed');
  assert.equal(failed.issues[0].code, 'MARKER_MISMATCH');
});

test('verifyBusiness: manifest 类型双向覆盖、id 与引用归属核对', async (t) => {
  {
    const cwd = await createWorkspace(t, {
      manifest: singleManifest(['item', 'extra']),
      business: singleBusiness(),
      experiments: { 'exp-item': itemExperiment() },
    });
    const { probe, log } = makeAdapterProbe();
    const result = await verifyBusiness(cwd, ADAPTER, probe);
    assert.equal(result.status, 'failed');
    assert.ok(result.issues.some((item) => item.code === 'TYPE_COVERAGE_MISSING'));
    assert.equal(log.length, 0);
  }
  {
    const cwd = await createWorkspace(t, {
      manifest: singleManifest(['item']),
      business: singleBusiness({ type: 'other' }),
      experiments: { 'exp-item': itemExperiment() },
    });
    const { probe } = makeAdapterProbe();
    const result = await verifyBusiness(cwd, ADAPTER, probe);
    assert.equal(result.status, 'failed');
    assert.ok(result.issues.some((item) => item.code === 'TYPE_NOT_DECLARED'));
  }
  {
    const manifest = singleManifest(['item']);
    manifest.id = 'other-adapter';
    const cwd = await createWorkspace(t, {
      manifest,
      business: singleBusiness(),
      experiments: { 'exp-item': itemExperiment() },
    });
    const result = await verifyBusiness(cwd, ADAPTER, makeAdapterProbe().probe);
    assert.equal(result.status, 'failed');
    assert.equal(result.issues[0].code, 'MANIFEST_ID_MISMATCH');
  }
  {
    const cwd = await createWorkspace(t, {
      manifest: singleManifest(['item']),
      business: singleBusiness({ ref: 'other-adapter@item=1' }),
      experiments: { 'exp-item': itemExperiment() },
    });
    const result = await verifyBusiness(cwd, ADAPTER, makeAdapterProbe().probe);
    assert.equal(result.status, 'failed');
    assert.ok(result.issues.some((item) => item.code === 'REF_OWNER_MISMATCH'));
  }
  {
    const cwd = await createWorkspace(t, {
      manifest: singleManifest(['item']),
      business: singleBusiness(),
      experiments: { 'exp-item': { ...itemExperiment(), ref: `${ADAPTER}@item=2` } },
    });
    const result = await verifyBusiness(cwd, ADAPTER, makeAdapterProbe().probe);
    assert.equal(result.status, 'failed');
    assert.ok(result.issues.some((item) => item.code === 'EXPERIMENT_INVALID'));
  }
});

test('verifyBusiness: ASG 类型、输出结构与 links 校验', async (t) => {
  {
    const cwd = await createWorkspace(t, {
      manifest: singleManifest(['item']),
      business: singleBusiness(),
      experiments: { 'exp-item': itemExperiment() },
    });
    const result = await verifyBusiness(
      cwd,
      ADAPTER,
      makeAdapterProbe({ wrongType: 'unknown-type' }).probe,
    );
    assert.equal(result.status, 'failed');
    const codes = result.issues.map((item) => item.code);
    assert.ok(codes.includes('ASG_TYPE_UNDECLARED'));
    assert.ok(codes.includes('ASG_TYPE_MISMATCH'));
  }
  {
    const cwd = await createWorkspace(t, {
      manifest: singleManifest(['item']),
      business: singleBusiness(),
      experiments: { 'exp-item': itemExperiment() },
    });
    const result = await verifyBusiness(
      cwd,
      ADAPTER,
      makeAdapterProbe({ omitData: true }).probe,
    );
    assert.equal(result.status, 'failed');
    assert.ok(result.issues.some((item) => item.code === 'OUTPUT_INVALID'));
  }
  {
    const cwd = await createWorkspace(t, {
      manifest: singleManifest(['item']),
      business: singleBusiness(),
      experiments: { 'exp-item': itemExperiment() },
    });
    const result = await verifyBusiness(
      cwd,
      ADAPTER,
      makeAdapterProbe({ links: { next: { ref: `${ADAPTER}@item=2` } } }).probe,
    );
    assert.equal(result.status, 'unknown');
    assert.deepEqual(result.issues, []);
  }
  {
    const cwd = await createWorkspace(t, {
      manifest: singleManifest(['item']),
      business: singleBusiness(),
      experiments: { 'exp-item': itemExperiment() },
    });
    const result = await verifyBusiness(
      cwd,
      ADAPTER,
      makeAdapterProbe({ links: { next: { ref: '' } } }).probe,
    );
    assert.equal(result.status, 'failed');
    assert.ok(result.issues.some((item) => item.code === 'INVALID_REF'));
  }
});

test('verifyBusiness: links、集合成员及搜索候选必须引用本适配器声明的类型', async t => {
  const cwd = await createWorkspace(t, { manifest: singleManifest(), business: singleBusiness() });
  const oldProbe = makeAdapterProbe({links: {next: {ref:`${ADAPTER}@item?page=2`}}}).probe;
  assert.equal((await verifyBusiness(cwd, ADAPTER, oldProbe, {strict:false})).status, 'unknown');
  assert.equal((await verifyBusiness(cwd, ADAPTER, oldProbe)).status, 'failed');
  for (const ref of ['other@item=2', `${ADAPTER}@note=2`, `${ADAPTER}@item=`]) {
    const report = await verifyBusiness(cwd, ADAPTER, makeAdapterProbe({links: {next: {ref}}}).probe);
    assert.equal(report.status, 'failed');
    assert.match(report.issues[0].code, /^REF_(OWNER|TYPE)_MISMATCH$/);
  }
  const graph = singleBusiness({type: 'collection', ref: `${ADAPTER}@collection=1`});
  const exp = itemExperiment();
  exp.ref = graph.nodes[0].ref;
  exp.expect.markers = [{path:'data.items', exists:true}];
  exp.perturbations = [];
  const collection = await createWorkspace(t, {manifest: singleManifest(['collection']), business: graph,
    experiments: { 'exp-item': exp }});
  const bad = await verifyBusiness(collection, ADAPTER, async () => ({calls: exp.expect.calls,
    value: {type:'collection', data:{items:[{ref:`${ADAPTER}@missing=1`}]}}}));
  assert.equal(bad.status, 'failed');
  assert.match(bad.issues[0].message, /data.items\[0\].ref/);
  const experiments = standardExperiments();
  experiments['exp-search'].mocks[0].result.results[0].ref = `${ADAPTER}@note=1`;
  const search = await verifyBusiness(await createWorkspace(t, { experiments }), ADAPTER, makeAdapterProbe().probe);
  assert.equal(search.issues[0].code, 'REF_TYPE_MISMATCH');
});

test('verifyBusiness: 调用目标与参数不匹配会失败', async (t) => {
  const cwd = await createWorkspace(t, {
    manifest: singleManifest(['item']),
    business: singleBusiness(),
    experiments: { 'exp-item': itemExperiment() },
  });
  const { probe, log } = makeAdapterProbe({ misreportCalls: true });
  const result = await verifyBusiness(cwd, ADAPTER, probe);
  assert.equal(result.status, 'failed');
  assert.ok(result.issues.some((item) => item.code === 'CALL_MISMATCH'));
  assert.equal(log.length, 1);
});

test('verifyBusiness: 输出标记路径断言失败会失败', async (t) => {
  const experiment = itemExperiment();
  experiment.expect.markers = [{ path: 'data.id', equals: '99' }];
  const cwd = await createWorkspace(t, {
    manifest: singleManifest(['item']),
    business: singleBusiness(),
    experiments: { 'exp-item': experiment },
  });
  const result = await verifyBusiness(cwd, ADAPTER, makeAdapterProbe().probe);
  assert.equal(result.status, 'failed');
  assert.ok(result.issues.some((item) => item.code === 'MARKER_MISMATCH'));
  assert.equal(result.issues[0].phase,'baseline');
  assert.equal(result.issues[0].expected,'99');
  assert.equal(result.issues[0].actual,'1');
  assert.equal(result.nodes[0].evidence[0].perturbations,0);
});

async function mapped(t, raw, marker, expected, project) {
  const exp=itemExperiment();
  exp.mocks[0].result=raw;
  exp.observed={markers:[marker]};
  exp.expect.markers=[{path:marker.to,equals:expected}];
  delete exp.perturbations;
  const cwd=await createWorkspace(t,{manifest:singleManifest(),business:singleBusiness(),experiments:{'exp-item':exp}});
  const inputs=[];
  const report=await verifyBusiness(cwd,ADAPTER,async ({mocks})=>{
    const value=mocks[0].result;
    inputs.push(value);
    return {calls:exp.expect.calls,value:{type:'item',data:project(value)}};
  });
  return {report,inputs,stats:report.nodes[0].evidence[0]};
}

test('整对象基线失败时列出各个不同的字段及缺失值，不做扰动或来源猜测', async t=>{
  const data={list:[{title:'书',id:2}],extra:null};
  const {report,inputs}=await mapped(t,{data},{from:'data',to:'data'},data,()=>({list:[{title:'画',id:3}]}));
  assert.equal(inputs.length,1);
  assert.deepEqual(report.issues.map(x=>[x.phase,x.declaredSource,x.expected,x.actual]),[
    ['baseline','data.list.0.title','书','画'],['baseline','data.list.0.id',2,3],['baseline','data.extra',null,{missing:true}]
  ]);
});

test('整段 $json 对数组、嵌套对象以及特殊键逐叶单变量扰动，发现深层常量', async t=>{
  const data={nested:[{'a.b':false,'$json':null,price:1.5},{id:4,description:''}],empty:[]};
  const raw={body:JSON.stringify({doc:JSON.stringify(data)})};
  const parse=r=>JSON.parse(JSON.parse(r.body).doc);
  const {report,inputs,stats}=await mapped(t,raw,{from:'body.$json.doc.$json',to:'data'},data,r=>{
    const d=parse(r);
    d.nested[0]['a.b']=false;
    d.nested[0]['$json']=null;
    d.nested[1].id=4;
    return d;
  });
  assert.equal(stats.perturbations,5);
  assert.equal(stats.sourceProbes,0);
  assert.equal(report.status,'failed');
  assert.deepEqual(report.issues.map(i=>i.path),['data.nested.0["a.b"]','data.nested.0["$json"]','data.nested.1.id']);
  assert.ok(report.issues.every(i=>i.phase==='perturbation' && !i.detectedSource && i.code==='MARKER_MISMATCH'));
  const flatten=r=>parse(r).nested.flatMap(row=>Object.values(row));
  for (const input of inputs.slice(1))assert.equal(flatten(input).filter((v,i)=>v!==flatten(raw)[i]).length,1);
});

test('相等不是因果：多来源、固定值和扰动导致上游错误时不认定唯一来源', async t=>{
  const input={a:1,b:1,c:1};
  const marker={from:'a',to:'data.id'};
  const many=await mapped(t,input,marker,1,r=>({id:Math.max(r.b,r.c)}));
  assert.deepEqual(many.report.issues[0].matchingSources,['b','c']);
  assert.equal(many.report.issues[0].detectedSource,undefined);
  const fixed=await mapped(t,input,marker,1,r=>{if(r.c!==1)throw Error('输入格式限制');return {id:1}});
  assert.deepEqual(fixed.report.issues[0].matchingSources,[]);
  assert.equal(fixed.report.issues.length,1);
  assert.equal(fixed.stats.sourceProbes,2);
  const invalid=await mapped(t,input,marker,1,r=>{if(r.a!==1)throw Error('上游拒绝');return {id:r.a}});
  assert.equal(invalid.report.issues[0].phase,'perturbation');
  assert.equal(invalid.report.issues[0].declaredSource,'a');
  assert.equal(invalid.stats.sourceProbes,0);
});

test('来源可以反向定位到文本 JSON，直接映射显式跳过时单独计数',async t=>{
  const raw={structuredContent:{code:7},content:[{text:'{"other":7}'}]};
  const marker={from:'structuredContent.code',to:'data.code'};
  const project=r=>({code:JSON.parse(r.content[0].text).other});
  const {report}=await mapped(t,raw,marker,7,project);
  assert.equal(report.issues[0].detectedSource,'content.0.text.$json.other');
  const skipped=await mapped(t,raw,{...marker,perturb:false},7,project);
  assert.equal(skipped.stats.skippedMarkers,1);
  assert.equal(skipped.inputs.length,1);
});

test('verifyBusiness: 错误传播——匹配错误码/消息通过，不匹配或吞错失败', async (t) => {
  function errorExperiment(expectError, mockResult) {
    return {
      id: 'exp-item',
      node: 'item',
      op: 'resolve',
      ref: `${ADAPTER}@item=1`,
      mocks: [
        {
          source: 'api.getItem',
          args: { id: '1' },
          result: mockResult,
        },
      ],
      expect: {
        calls: [{ source: 'api.getItem', args: { id: '1' } }],
        error: expectError,
      },
    };
  }
  const upstreamError = { error: { code: 'OBJECT_DENIED', message: 'denied item 1' } };
  {
    const cwd = await createWorkspace(t, {
      manifest: singleManifest(['item']),
      business: singleBusiness(),
      experiments: {
        'exp-item': errorExperiment({ code: 'OBJECT_DENIED', messageIncludes: 'denied' }, upstreamError),
      },
    });
    const result = await verifyBusiness(cwd, ADAPTER, makeAdapterProbe().probe);
    assert.equal(result.status, 'unknown');
    assert.deepEqual(result.issues, []);
  }
  {
    const cwd = await createWorkspace(t, {
      manifest: singleManifest(['item']),
      business: singleBusiness(),
      experiments: {
        'exp-item': errorExperiment({ code: 'OBJECT_OTHER' }, upstreamError),
      },
    });
    const result = await verifyBusiness(cwd, ADAPTER, makeAdapterProbe().probe);
    assert.equal(result.status, 'failed');
    assert.ok(result.issues.some((item) => item.code === 'ERROR_MISMATCH'));
  }
  {
    const cwd = await createWorkspace(t, {
      manifest: singleManifest(['item']),
      business: singleBusiness(),
      experiments: {
        'exp-item': errorExperiment({ code: 'OBJECT_DENIED' }, { id: '1', title: 'One' }),
      },
    });
    const result = await verifyBusiness(cwd, ADAPTER, makeAdapterProbe().probe);
    assert.equal(result.status, 'failed');
    assert.ok(result.issues.some((item) => item.code === 'ERROR_MISMATCH'));
  }
  {
    const experiment = itemExperiment();
    experiment.mocks[0].result = upstreamError;
    const cwd = await createWorkspace(t, {
      manifest: singleManifest(['item']),
      business: singleBusiness(),
      experiments: { 'exp-item': experiment },
    });
    const result = await verifyBusiness(cwd, ADAPTER, makeAdapterProbe().probe);
    assert.equal(result.status, 'failed');
    assert.ok(result.issues.some((item) => item.code === 'UNEXPECTED_ERROR'));
  }
});

test('verifyBusiness: 单变量扰动检出固定 ID 输出', async (t) => {
  {
    const cwd = await createWorkspace(t, {
      manifest: singleManifest(['item']),
      business: singleBusiness(),
      experiments: { 'exp-item': itemExperiment() },
    });
    const result = await verifyBusiness(
      cwd,
      ADAPTER,
      makeAdapterProbe({ fixedId: true }).probe,
    );
    assert.equal(result.status, 'failed');
    assert.ok(result.issues.some((item) =>
      item.experimentId === 'exp-item' && item.code === 'MARKER_MISMATCH'));
  }
  {
    const experiment = itemExperiment();
    delete experiment.perturbations[0].expect.markers;
    const cwd = await createWorkspace(t, {
      manifest: singleManifest(['item']),
      business: singleBusiness(),
      experiments: { 'exp-item': experiment },
    });
    const result = await verifyBusiness(
      cwd,
      ADAPTER,
      makeAdapterProbe({ fixedId: true }).probe,
    );
    assert.equal(result.status, 'failed');
    assert.ok(result.issues.some((item) => item.code === 'PERTURBATION_UNDETECTED'));
  }
});

test('verifyBusiness: 扰动必须且只能修改一个变量', async (t) => {
  const experiment = itemExperiment();
  experiment.perturbations[0].set = {
    'mocks.0.result.id': '7',
    'mocks.0.result.title': 'Seven',
  };
  const cwd = await createWorkspace(t, {
    manifest: singleManifest(['item']),
    business: singleBusiness(),
    experiments: { 'exp-item': experiment },
  });
  const result = await verifyBusiness(cwd, ADAPTER, makeAdapterProbe().probe);
  assert.equal(result.status, 'failed');
  assert.ok(result.issues.some((item) => item.code === 'EXPERIMENT_INVALID'));
});

test('verifyBusiness: 搜索输出结构校验与候选引用格式', async (t) => {
  {
    const experiment = standardExperiments()['exp-search'];
    const cwd = await createWorkspace(t, {
      manifest: singleManifest(['item']),
      business: {
        nodes: [searchNode('search', 'item', 'find item', [], ['exp-search'])],
      },
      experiments: { 'exp-search': experiment },
    });
    const result = await verifyBusiness(cwd, ADAPTER, makeAdapterProbe().probe);
    assert.equal(result.status, 'unknown');
    assert.deepEqual(result.issues, []);
  }
  {
    const experiment = standardExperiments()['exp-search'];
    const cwd = await createWorkspace(t, {
      manifest: singleManifest(['item']),
      business: {
        nodes: [searchNode('search', 'item', 'find item', [], ['exp-search'])],
      },
      experiments: { 'exp-search': experiment },
    });
    const result = await verifyBusiness(
      cwd,
      ADAPTER,
      makeAdapterProbe({ searchOmitOk: true }).probe,
    );
    assert.equal(result.status, 'failed');
    assert.ok(result.issues.some((item) => item.code === 'OUTPUT_INVALID'));
  }
  {
    const experiment = standardExperiments()['exp-search'];
    experiment.mocks[0].result.results = [{ ref: 'not-a-ref', text: 'bad' }];
    const cwd = await createWorkspace(t, {
      manifest: singleManifest(['item']),
      business: {
        nodes: [searchNode('search', 'item', 'find item', [], ['exp-search'])],
      },
      experiments: { 'exp-search': experiment },
    });
    const result = await verifyBusiness(cwd, ADAPTER, makeAdapterProbe().probe);
    assert.equal(result.status, 'failed');
    assert.ok(result.issues.some((item) => item.code === 'INVALID_REF'));
  }
});

test('verifyBusiness: 缺失文件、坏 JSON、非法业务图返回 failed', async (t) => {
  {
    const cwd = await createWorkspace(t, { manifest: null });
    const result = await verifyBusiness(cwd, ADAPTER, makeAdapterProbe().probe);
    assert.equal(result.status, 'failed');
    assert.equal(result.issues[0].code, 'FILE_MISSING');
  }
  {
    const cwd = await createWorkspace(t, { business: null });
    const result = await verifyBusiness(cwd, ADAPTER, makeAdapterProbe().probe);
    assert.equal(result.status, 'failed');
    assert.equal(result.issues[0].code, 'FILE_MISSING');
  }
  {
    const cwd = await createWorkspace(t, {
      manifest: singleManifest(['item']),
      business: singleBusiness(),
      experiments: { 'exp-item': '{not json' },
    });
    const result = await verifyBusiness(cwd, ADAPTER, makeAdapterProbe().probe);
    assert.equal(result.status, 'failed');
    assert.equal(result.issues[0].code, 'INVALID_JSON');
  }
  {
    const cwd = await createWorkspace(t, {
      manifest: singleManifest(['item']),
      business: {
        nodes: [
          objectNode('a', 'item', `${ADAPTER}@item=1`, ['b'], ['exp-item']),
          objectNode('b', 'item', `${ADAPTER}@item=2`, ['a'], ['exp-item']),
        ],
      },
      experiments: { 'exp-item': itemExperiment() },
    });
    const result = await verifyBusiness(cwd, ADAPTER, makeAdapterProbe().probe);
    assert.equal(result.status, 'failed');
    assert.equal(result.issues[0].code, 'CYCLE');
  }
});
