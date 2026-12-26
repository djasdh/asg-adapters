import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { probe } from '../factory/probe.mjs';
import { verifyBusiness } from '../factory/dag.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const SERVER_SCRIPT = `
import fs from 'node:fs';
import readline from 'node:readline';

if (process.env.PID_FILE) fs.writeFileSync(process.env.PID_FILE, String(process.pid));

const pages = [
  [
    { name: 'echo', description: '回显参数', inputSchema: { type: 'object' } },
    { name: 'hang', description: '不返回', inputSchema: { type: 'object' } },
  ],
  [
    { name: 'echo_args', description: '再次回显', inputSchema: { type: 'object' } },
  ],
];

function send(message) {
  process.stdout.write(JSON.stringify(message) + '\\n');
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', (line) => {
  if (!line.trim()) return;
  const message = JSON.parse(line);
  const id = message.id;
  if (message.method === 'initialize') {
    send({
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: message.params.protocolVersion,
        capabilities: { tools: {} },
      serverInfo: { name: 'probe-test-server', version: process.env.SERVER_VERSION ?? '1.0.0' },
      },
    });
    return;
  }
  if (message.method === 'notifications/initialized') return;
  if (message.method === 'tools/list') {
    const cursor = message.params?.cursor;
    const index = cursor ? Number(cursor) : 0;
    const tools = pages[index] ?? [];
    const next = index + 1 < pages.length ? String(index + 1) : undefined;
    send({ jsonrpc: '2.0', id, result: { tools, ...(next ? { nextCursor: next } : {}) } });
    return;
  }
  if (message.method === 'tools/call') {
    const name = message.params?.name;
    const args = message.params?.arguments ?? {};
    if (name === 'hang') return;
    if (name === 'echo' || name === 'echo_args') {
      send({
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: JSON.stringify(args) }],
          structuredContent: args,
        },
      });
      return;
    }
    send({ jsonrpc: '2.0', id, error: { code: -32602, message: '未知工具：' + name } });
    return;
  }
  if (id !== undefined) {
    send({ jsonrpc: '2.0', id, error: { code: -32601, message: 'Method not found' } });
  }
});
rl.on('close', () => process.exit(0));
process.stdin.on('end', () => process.exit(0));
`;

const ADAPTER_SCRIPT = `
function parseResult(result) {
  if (result?.isError) throw new Error('读取失败');
  if (result?.structuredContent !== undefined) return result.structuredContent;
  return JSON.parse(result.content[0].text);
}

export async function resolve(address, { signal } = {}, ctx) {
  const match = /^item=(\\d+)$/.exec(String(address));
  if (!match) throw Object.assign(new Error('未知地址'), { code: 'OBJECT_INVALID_REF' });
  const id = Number(match[1]);
  if (id === 403) throw Object.assign(new Error('无权限'), { code: 'OBJECT_AUTH_REQUIRED' });
  const result = await ctx.mcp.call('items_get', { id }, { signal });
  return { type: 'item', data: parseResult(result) };
}

export const engine = {
  id: 'gateway.search:demo',
  group: 'gateway.search',
  name: 'demo',
  capabilities: () => [],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const result = await ctx.mcp.call('search_source', {
        q: query,
        limit: options.recallLimit,
      });
      if (result?.isError) {
        return { ok: false, latencyMs: 1, error: { kind: 'api', message: '搜索失败' } };
      }
      const data = parseResult(result);
      return { ok: true, latencyMs: 1, results: data.results ?? [] };
    },
  },
};
`;

async function makeTempDir(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'asg-probe-test-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
}

async function writeServer(t) {
  const dir = await makeTempDir(t);
  const serverPath = path.join(dir, 'server.mjs');
  await fs.writeFile(serverPath, SERVER_SCRIPT, 'utf8');
  return { dir, serverPath };
}

async function writeAdapter(t) {
  const dir = await makeTempDir(t);
  await fs.mkdir(path.join(dir, 'adapter'), { recursive: true });
  await fs.writeFile(path.join(dir, 'adapter', 'index.mjs'), ADAPTER_SCRIPT, 'utf8');
  return dir;
}

function rawResult(payload) {
  return {
    content: [{ type: 'text', text: JSON.stringify(payload) }],
    structuredContent: payload,
  };
}

async function waitFor(predicate, timeoutMs = 4000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return true;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return false;
}

test('inspect 真实 stdio 并完整分页 tools/list', async (t) => {
  const { dir, serverPath } = await writeServer(t);
  const result = await probe(
    {
      op: 'inspect',
      transport: { type: 'stdio', command: process.execPath, args: [serverPath] },
    },
    dir,
  );
  assert.equal(result.error, undefined);
  assert.equal(result.value.pages, 2);
  assert.deepEqual(
    result.value.tools.map((tool) => tool.name),
    ['echo', 'hang', 'echo_args'],
  );
  assert.deepEqual(result.calls, []);
});

test('invoke 通过真实 stdio 调用工具并记录调用', async (t) => {
  const { dir, serverPath } = await writeServer(t);
  const result = await probe(
    {
      op: 'invoke',
      transport: { type: 'stdio', command: process.execPath, args: [serverPath] },
      tool: 'echo',
      args: { text: '你好' },
    },
    dir,
  );
  assert.equal(result.error, undefined);
  assert.deepEqual(result.value.structuredContent, { text: '你好' });
  assert.deepEqual(result.calls, [{ source: 'echo', args: { text: '你好' } }]);
});

test('inspect 与 invoke 支持真实 streamable-http 并传递 headers', async (t) => {
  let seenHeader;
  const server = http.createServer(async (req, res) => {
    seenHeader = req.headers['x-probe'];
    if (req.method === 'GET') {
      res.writeHead(405);
      res.end();
      return;
    }
    if (req.method !== 'POST') {
      res.writeHead(404);
      res.end();
      return;
    }
    let body = '';
    for await (const chunk of req) body += chunk;
    const message = JSON.parse(body);
    const send = (payload, status = 200) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(payload));
    };
    if (message.method === 'initialize') {
      send({
        jsonrpc: '2.0',
        id: message.id,
        result: {
          protocolVersion: message.params.protocolVersion,
          capabilities: { tools: {} },
          serverInfo: { name: 'http-probe-server', version: '1.0.0' },
        },
      });
      return;
    }
    if (message.method === 'notifications/initialized') {
      res.writeHead(202);
      res.end();
      return;
    }
    if (message.method === 'tools/list') {
      send({
        jsonrpc: '2.0',
        id: message.id,
        result: { tools: [{ name: 'echo', inputSchema: { type: 'object' } }] },
      });
      return;
    }
    if (message.method === 'tools/call') {
      const args = message.params?.arguments ?? {};
      send({
        jsonrpc: '2.0',
        id: message.id,
        result: {
          content: [{ type: 'text', text: JSON.stringify(args) }],
          structuredContent: args,
        },
      });
      return;
    }
    send({ jsonrpc: '2.0', id: message.id, error: { code: -32601, message: 'not found' } });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(
    () =>
      new Promise((resolve) => {
        server.close(resolve);
        server.closeAllConnections?.();
      }),
  );
  const { port } = server.address();
  const url = `http://127.0.0.1:${port}/mcp`;
  const transport = { type: 'http', url, headers: { 'x-probe': 'ok' } };
  const inspected = await probe({ op: 'inspect', transport });
  assert.equal(inspected.error, undefined);
  assert.equal(inspected.value.tools[0].name, 'echo');
  assert.equal(seenHeader, 'ok');
  const invoked = await probe({
    op: 'invoke',
    transport,
    tool: 'echo',
    args: { a: 1 },
  });
  assert.equal(invoked.error, undefined);
  assert.deepEqual(invoked.value.structuredContent, { a: 1 });
});

test('超时返回 TIMEOUT 且清理 stdio 子进程', async (t) => {
  const { dir, serverPath } = await writeServer(t);
  const pidFile = path.join(dir, 'server.pid');
  const started = Date.now();
  const result = await probe(
    {
      op: 'invoke',
      transport: {
        type: 'stdio',
        command: process.execPath,
        args: [serverPath],
        env: { PID_FILE: pidFile },
      },
      tool: 'hang',
      args: {},
      timeout_ms: 400,
    },
    dir,
  );
  assert.equal(result.error?.code, 'TIMEOUT');
  assert.ok(Date.now() - started < 5000);
  const pid = Number((await fs.readFile(pidFile, 'utf8')).trim());
  assert.ok(Number.isInteger(pid) && pid > 0);
  const gone = await waitFor(() => {
    try {
      process.kill(pid, 0);
      return false;
    } catch {
      return true;
    }
  });
  assert.equal(gone, true, '超时后 stdio 子进程应被清理');
});

test('compare 输出差异路径', async () => {
  const result = await probe({
    op: 'compare',
    left: { a: 1, b: { c: [1, 2] } },
    right: { a: 1, b: { c: [1, 3], d: 4 } },
  });
  assert.equal(result.error, undefined);
  assert.equal(result.value.equal, false);
  assert.deepEqual(
    result.value.diffs.map((item) => item.path),
    ['$.b.c[1]', '$.b.d'],
  );
});

test('perturb 批量输入并记录差异路径', async (t) => {
  const { dir, serverPath } = await writeServer(t);
  const result = await probe(
    {
      op: 'perturb',
      transport: { type: 'stdio', command: process.execPath, args: [serverPath] },
      tool: 'echo',
      inputs: [{ text: 'a' }, { text: 'b' }, { text: 'a' }],
    },
    dir,
  );
  assert.equal(result.error, undefined);
  assert.equal(result.value.runs.length, 3);
  assert.equal(result.calls.length, 3);
  assert.equal(result.value.comparisons[0].equal, false);
  assert.ok(result.value.comparisons[0].paths.includes('$.structuredContent.text'));
  assert.equal(result.value.comparisons[1].equal, true);
  assert.deepEqual(result.value.comparisons[1].paths, []);
});

test('observe: 从真实 stdio 会话复核两组回放，实验被改写、记录损坏或缺失时不计作观测', async t => {
  const dir = await writeAdapter(t);
  const { serverPath } = await writeServer(t);
  await fs.writeFile(path.join(dir, 'adapter/asg-extension.json'), JSON.stringify({id:'demo', objects:[{type:'item'}]}));
  const request = {
    op: 'observe', tool: 'echo', source: 'items_get', node: {id:'doc', kind:'object', type:'item'},
    transport: {type:'stdio', command:process.execPath, args:[serverPath], env:{TOKEN:'omit-this-token', SERVER_VERSION:''}},
    cases: [1, 2].map(id => ({ref:`demo@item=${id}`, args:{id}})),
    markers: [{from:'structuredContent.id', to:'data.id'}],
  };
  for (const extra of [{simulated:true}, {mocks:[]}, {node:{...request.node, id:'../unsafe'}}]) {
    const rejected = await probe({...request, ...extra}, dir);
    assert.equal(rejected.error.code, 'INVALID_REQUEST');
    assert.deepEqual(rejected.calls, []);
  }
  const result = await probe(request, dir);
  assert.equal(result.error, undefined);
  const record = path.join(dir, 'observations/doc.trace.json');
  const raw = await fs.readFile(record, 'utf8');
  assert.ok(!raw.includes('omit-this-token'));
  const trace = JSON.parse(raw);
  assert.equal(trace.session.server.name, 'probe-test-server');
  assert.equal(trace.session.server.version, '');
  assert.equal(trace.runs[1].value.structuredContent.id, 2);
  const verify = () => verifyBusiness(dir, 'demo', probe);
  const ok = await verify();
  assert.equal(ok.status, 'passed');
  assert.deepEqual(ok.nodes[0].evidence.map(e => e.perturbations), [1, 1]);
  const dag = path.join(dir,'business.dag.json');
  const originalGraph = await fs.readFile(dag,'utf8');
  const graph = JSON.parse(originalGraph);
  delete graph.nodes[0].observation;
  Object.assign(graph.nodes[0], { source:'items_get', upstream_tool:'echo' });
  await fs.writeFile(dag, JSON.stringify(graph));
  assert.equal((await verify()).status, 'passed');
  graph.nodes[0].source = 'wrong';
  await fs.writeFile(dag, JSON.stringify(graph));
  assert.equal((await verify()).status, 'unknown');
  await fs.writeFile(dag,originalGraph);

  const file = path.join(dir, 'experiments/doc-0.json');
  const original = await fs.readFile(file, 'utf8');
  const exp = JSON.parse(original);
  exp.mocks[0].result.structuredContent.id = 42;
  exp.expect.markers[0].equals = 42;
  await fs.writeFile(file, JSON.stringify(exp));
  const changed = await verify();
  assert.equal(changed.status, 'unknown');
  assert.deepEqual(changed.nodes[0].evidence.map(e => e.status), ['unknown', 'passed']);
  await fs.writeFile(file, original);
  await fs.writeFile(record, raw.replace('probe-test-server', 'other-server'));
  assert.equal((await verify()).status, 'unknown');
  await fs.rm(record);
  assert.equal((await verify()).status, 'unknown');
  exp.expect.markers[0].equals = 0;
  await fs.writeFile(file, JSON.stringify(exp));
  const failed = await verify();
  assert.equal(failed.status, 'failed');
  assert.equal(failed.issues[0].code, 'MARKER_MISMATCH');
});

test('observe 采集双通道原始样本：纠正映射后重新采集，基线与扰动都通过才计为有证据', async t=>{
  const dir=await writeAdapter(t);
  const {serverPath}=await writeServer(t);
  await fs.writeFile(path.join(dir,'adapter/asg-extension.json'),JSON.stringify({id:'demo',objects:[{type:'item'}]}));
  const collect=async from=>{
    const result=await probe({op:'observe',tool:'echo',source:'items_get',node:{id:'doc',kind:'object',type:'item'},
      transport:{type:'stdio',command:process.execPath,args:[serverPath]},
      cases:[1,2].map(id=>({ref:`demo@item=${id}`,args:{id}})),markers:[{from,to:'data'}]},dir);
    assert.equal(result.error,undefined);
    return verifyBusiness(dir,'demo',probe);
  };
  const wrong=await collect('content.0.text.$json');
  assert.equal(wrong.status,'failed');
  assert.deepEqual(wrong.issues.map(i=>i.detectedSource),['structuredContent.id','structuredContent.id']);
  const fixed=await collect('structuredContent');
  assert.equal(fixed.status,'passed');
  assert.deepEqual(fixed.nodes[0].evidence.map(e=>[e.baseline,e.perturbations,e.sourceProbes]),[['passed',1,0],['passed',1,0]]);
});

test('resolve 注入 mocks、记录 calls 并保留适配器错误码', async (t) => {
  const dir = await writeAdapter(t);
  const ok = await probe(
    {
      op: 'resolve',
      ref: 'demo@item=2',
      mocks: [
        { source: 'items_get', args: { id: 1 }, result: rawResult({ id: 1, name: '一' }) },
        { source: 'items_get', args: { id: 2 }, result: rawResult({ id: 2, name: '二' }) },
      ],
    },
    dir,
  );
  assert.equal(ok.error, undefined);
  assert.deepEqual(ok.value, { type: 'item', data: { id: 2, name: '二' } });
  assert.deepEqual(ok.calls, [{ source: 'items_get', args: { id: 2 } }]);

  const injected = await probe(
    {
      op: 'resolve',
      ref: 'demo@item=9',
      mocks: [
        {
          source: 'items_get',
          args: { id: 9 },
          error: { code: 'UPSTREAM_DOWN', message: '上游不可用' },
        },
      ],
    },
    dir,
  );
  assert.equal(injected.value, null);
  assert.deepEqual(injected.error, { code: 'UPSTREAM_DOWN', message: '上游不可用' });
  assert.deepEqual(injected.calls, [{ source: 'items_get', args: { id: 9 } }]);

  const invalid = await probe({ op: 'resolve', ref: 'demo@bad' }, dir);
  assert.equal(invalid.error?.code, 'OBJECT_INVALID_REF');
  assert.deepEqual(invalid.calls, []);

  const denied = await probe({ op: 'resolve', ref: 'demo@item=403' }, dir);
  assert.equal(denied.error?.code, 'OBJECT_AUTH_REQUIRED');
});

test('resolve 支持 query 搜索', async (t) => {
  const dir = await writeAdapter(t);
  const result = await probe(
    {
      op: 'resolve',
      query: '猫',
      recallLimit: 3,
      mocks: [
        {
          source: 'search_source',
          args: { q: '猫', limit: 3 },
          result: rawResult({ results: [{ ref: 'demo@item=1', text: '一只猫' }] }),
        },
      ],
    },
    dir,
  );
  assert.equal(result.error, undefined);
  assert.equal(result.value.ok, true);
  assert.deepEqual(result.value.results, [{ ref: 'demo@item=1', text: '一只猫' }]);
  assert.deepEqual(result.calls, [{ source: 'search_source', args: { q: '猫', limit: 3 } }]);
});

test('resolve 不传 mocks 时读取 gateway.yaml 并按来源覆盖 transport', async (t) => {
  const dir = await writeAdapter(t);
  const { serverPath } = await writeServer(t);
  await fs.writeFile(
    path.join(dir, 'adapter', 'gateway.yaml'),
    `search:
  sources:
    items_get:
      type: mcp
      adapter_only: true
      tool: echo
      transport:
        type: stdio
        command: __never_used__
        args: []
      timeout_ms: 5000
extensions:
  demo:
    mcp_sources: [items_get]
`,
    'utf8',
  );
  const result = await probe(
    {
      op: 'resolve',
      ref: 'demo@item=42',
      transports: {
        items_get: {
          type: 'stdio',
          command: process.execPath,
          args: [serverPath],
        },
      },
    },
    dir,
  );
  assert.equal(result.error, undefined);
  assert.deepEqual(result.value, { type: 'item', data: { id: 42 } });
  assert.deepEqual(result.calls, [{ source: 'items_get', args: { id: 42 } }]);
});

test('CLI 输出 JSON', () => {
  const output = spawnSync(
    process.execPath,
    [
      path.join(REPO_ROOT, 'factory', 'probe.mjs'),
      JSON.stringify({ op: 'compare', left: { a: 1 }, right: { a: 2 } }),
    ],
    { cwd: REPO_ROOT, encoding: 'utf8' },
  );
  assert.equal(output.status, 0, output.stderr);
  const parsed = JSON.parse(output.stdout);
  assert.equal(parsed.value.equal, false);
  assert.equal(parsed.value.diffs[0].path, '$.a');
});
