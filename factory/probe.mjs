/** 固定黑盒实验探针：真实 MCP 探查、对照扰动与适配器解析。 */

import fs from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { parse as parseYaml } from 'yaml';
import { sourceValue } from './perturbation.mjs';

const DEFAULT_TIMEOUT_MS = 30_000;
const MAX_LIST_PAGES = 1_000;
let importCounter = 0;

function makeError(code, message) {
  return Object.assign(new Error(message), { code });
}

function errorInfo(error) {
  if (error && typeof error === 'object') {
    let code = 'ERROR';
    if (typeof error.code === 'string' && error.code) code = error.code;
    else if (typeof error.code === 'number') code = error.code;
    else if (typeof error.name === 'string' && error.name && error.name !== 'Error') code = error.name;
    const message =
      typeof error.message === 'string' && error.message
        ? error.message
        : String(error);
    return { code, message };
  }
  return { code: 'ERROR', message: String(error) };
}

function normalizeTimeout(value, fallback = DEFAULT_TIMEOUT_MS) {
  const number = Number(value);
  if (Number.isFinite(number) && number > 0) return Math.floor(number);
  return fallback;
}

function cloneData(value) {
  if (value === undefined) return undefined;
  try {
    return structuredClone(value);
  } catch {
    try {
      return JSON.parse(JSON.stringify(value));
    } catch {
      return value;
    }
  }
}

function cloneArgs(args) {
  if (args === undefined) return {};
  return cloneData(args);
}

async function pathExists(filePath) {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

function deepDiff(left, right, pathText = '$', out = []) {
  if (Object.is(left, right)) return out;
  if (left === right) return out;
  if (Number.isNaN(left) && Number.isNaN(right)) return out;

  const leftObject = left !== null && typeof left === 'object';
  const rightObject = right !== null && typeof right === 'object';
  if (leftObject && rightObject) {
    const leftArray = Array.isArray(left);
    const rightArray = Array.isArray(right);
    if (leftArray !== rightArray) {
      out.push({ path: pathText, left, right });
      return out;
    }
    if (leftArray) {
      const length = Math.max(left.length, right.length);
      for (let index = 0; index < length; index += 1) {
        const childPath = `${pathText}[${index}]`;
        if (index >= left.length) {
          out.push({ path: childPath, left: undefined, right: right[index] });
        } else if (index >= right.length) {
          out.push({ path: childPath, left: left[index], right: undefined });
        } else {
          deepDiff(left[index], right[index], childPath, out);
        }
      }
      return out;
    }
    const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
    for (const key of keys) {
      const childPath = /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(key)
        ? `${pathText}.${key}`
        : `${pathText}[${JSON.stringify(key)}]`;
      const hasLeft = Object.prototype.hasOwnProperty.call(left, key);
      const hasRight = Object.prototype.hasOwnProperty.call(right, key);
      if (!hasLeft) {
        out.push({ path: childPath, left: undefined, right: right[key] });
      } else if (!hasRight) {
        out.push({ path: childPath, left: left[key], right: undefined });
      } else {
        deepDiff(left[key], right[key], childPath, out);
      }
    }
    return out;
  }
  out.push({ path: pathText, left, right });
  return out;
}

function sameValue(left, right) {
  return deepDiff(left, right).length === 0;
}

function resolveEnvString(value) {
  if (typeof value !== 'string') return String(value);
  return value.replace(/env:([A-Za-z_][A-Za-z0-9_]*)/g, (_match, name) => {
    const resolved = process.env[name];
    if (resolved === undefined) {
      throw makeError('ENV_MISSING', `缺少环境变量 ${name}`);
    }
    return resolved;
  });
}

function resolveEnvMap(value) {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'object' || Array.isArray(value)) {
    throw makeError('TRANSPORT_INVALID', 'env/headers 必须是对象');
  }
  const output = {};
  for (const [key, item] of Object.entries(value)) {
    output[key] = resolveEnvString(item);
  }
  return output;
}

function normalizeTransport(raw, root) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw makeError('TRANSPORT_INVALID', '缺少有效的 transport 配置');
  }
  let type = raw.type;
  if (!type) {
    if (raw.command) type = 'stdio';
    else if (raw.url) type = 'http';
  }
  if (type === 'stdio') {
    if (typeof raw.command !== 'string' || !raw.command.trim()) {
      throw makeError('TRANSPORT_INVALID', 'stdio transport 缺少 command');
    }
    let args = [];
    if (raw.args !== undefined) {
      if (!Array.isArray(raw.args)) {
        throw makeError('TRANSPORT_INVALID', 'stdio transport.args 必须是数组');
      }
      args = raw.args.map((item) => String(item));
    }
    const env = resolveEnvMap(raw.env);
    const cwd =
      typeof raw.cwd === 'string' && raw.cwd
        ? path.resolve(root, raw.cwd)
        : root;
    return { type: 'stdio', command: raw.command, args, env, cwd };
  }
  if (type === 'http' || type === 'streamable-http' || type === 'streamable_http') {
    if (typeof raw.url !== 'string' || !raw.url.trim()) {
      throw makeError('TRANSPORT_INVALID', 'http transport 缺少 url');
    }
    let url;
    try {
      url = new URL(raw.url).toString();
    } catch {
      throw makeError('TRANSPORT_INVALID', `无效的 HTTP 地址：${raw.url}`);
    }
    const headers = resolveEnvMap(raw.headers);
    return { type: 'http', url, headers };
  }
  throw makeError('TRANSPORT_INVALID', `不支持的 transport 类型：${String(type)}`);
}

function createClientTransport(transport) {
  if (transport.type === 'stdio') {
    return new StdioClientTransport({
      command: transport.command,
      args: transport.args,
      env: transport.env,
      cwd: transport.cwd,
      stderr: 'pipe',
    });
  }
  const options = {};
  if (transport.headers && Object.keys(transport.headers).length > 0) {
    options.requestInit = { headers: transport.headers };
  }
  return new StreamableHTTPClientTransport(new URL(transport.url), options);
}

async function closeSession(entry) {
  if (!entry) return;
  try {
    await entry.client?.close();
  } catch {
    /* 清理失败不影响探针结果 */
  }
  try {
    await entry.transport?.close();
  } catch {
    /* 清理失败不影响探针结果 */
  }
}

async function withTimeout(timeoutMs, fn) {
  const controller = new AbortController();
  const timeoutError = makeError('TIMEOUT', `操作超时（${timeoutMs}ms）`);
  let timer;
  let rejectTimeout;
  const timeoutPromise = new Promise((_, reject) => {
    rejectTimeout = reject;
  });
  timer = setTimeout(() => {
    controller.abort(timeoutError);
    rejectTimeout(timeoutError);
  }, timeoutMs);
  try {
    return await Promise.race([
      Promise.resolve()
        .then(() => fn(controller.signal))
        .catch((error) => {
          if (controller.signal.aborted && controller.signal.reason?.code === 'TIMEOUT') {
            throw controller.signal.reason;
          }
          throw error;
        }),
      timeoutPromise,
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function withMcpClient(request, root, fn) {
  const timeoutMs = normalizeTimeout(request.timeout_ms);
  const normalized = normalizeTransport(request.transport, root);
  let entry;
  let diagnostic = '';
  try {
    return await withTimeout(timeoutMs, async (signal) => {
      const client = new Client({ name: 'asg-probe', version: '0.1.0' });
      const transport = createClientTransport(normalized);
      transport.stderr?.on('data', part => { diagnostic = (diagnostic + part).slice(-2000); });
      entry = { client, transport };
      await client.connect(transport, { signal, timeout: timeoutMs });
      return await fn(client, signal, timeoutMs, normalized.type);
    });
  } catch (e) {
    if (diagnostic) throw makeError(e.code ?? 'MCP_FAILED', `${e.message}\n${diagnostic}`);
    throw e;
  } finally {
    await closeSession(entry);
  }
}

async function findAdapterDir(root) {
  const candidates = [path.join(root, 'adapter'), root];
  for (const directory of candidates) {
    if (await pathExists(path.join(directory, 'index.mjs'))) return directory;
  }
  return path.join(root, 'adapter');
}

async function loadGateway(adapterDir, root) {
  const candidates = [path.join(adapterDir, 'gateway.yaml'), path.join(root, 'gateway.yaml')];
  const seen = new Set();
  for (const gatewayPath of candidates) {
    if (seen.has(gatewayPath)) continue;
    seen.add(gatewayPath);
    if (!(await pathExists(gatewayPath))) continue;
    let document;
    try {
      document = parseYaml(await fs.readFile(gatewayPath, 'utf8'));
    } catch (error) {
      throw makeError('GATEWAY_INVALID', `gateway.yaml 解析失败：${errorInfo(error).message}`);
    }
    if (document === null || document === undefined) return { found: true, sources: {} };
    if (typeof document !== 'object' || Array.isArray(document)) {
      throw makeError('GATEWAY_INVALID', 'gateway.yaml 顶层必须是对象');
    }
    const sources = document.search?.sources ?? document.sources ?? {};
    if (sources === null || typeof sources !== 'object' || Array.isArray(sources)) {
      throw makeError('GATEWAY_INVALID', 'gateway.yaml 的 sources 必须是对象');
    }
    return { found: true, sources };
  }
  return { found: false, sources: {} };
}

export async function loadAdapterModule(root) {
  const adapterDir = await findAdapterDir(root);
  const entryPath = path.join(adapterDir, 'index.mjs');
  if (!(await pathExists(entryPath))) {
    throw makeError('ADAPTER_NOT_FOUND', `找不到适配器入口：${entryPath}`);
  }
  importCounter += 1;
  const url = `${pathToFileURL(entryPath).href}?probe=${Date.now()}-${importCounter}`;
  let module;
  try {
    module = await import(url);
  } catch (error) {
    throw makeError('ADAPTER_IMPORT_FAILED', `加载 adapter/index.mjs 失败：${errorInfo(error).message}`);
  }
  return { adapterDir, module };
}

function adapterAddress(ref) {
  const text = String(ref);
  const at = text.indexOf('@');
  return at >= 0 ? text.slice(at + 1) : text;
}

function injectedError(spec) {
  if (spec instanceof Error) return spec;
  if (typeof spec === 'string') return makeError('MOCK_ERROR', spec);
  if (spec && typeof spec === 'object') {
    const message =
      typeof spec.message === 'string' && spec.message
        ? spec.message
        : spec.code
          ? String(spec.code)
          : '注入的上游错误';
    const error = new Error(message);
    error.code = spec.code ?? 'MOCK_ERROR';
    return error;
  }
  return makeError('MOCK_ERROR', String(spec ?? '注入的上游错误'));
}

function createMockState(mocks) {
  return mocks.map((mock, index) => {
    if (!mock || typeof mock !== 'object' || Array.isArray(mock)) {
      throw makeError('INVALID_REQUEST', `mocks[${index}] 必须是对象`);
    }
    return { mock, used: false };
  });
}

function pickMock(mockStates, source, args) {
  for (const state of mockStates) {
    if (state.used) continue;
    const { mock } = state;
    if (mock.source !== undefined && mock.source !== source && mock.source !== '*') continue;
    if (mock.args !== undefined && !sameValue(mock.args, args)) continue;
    state.used = true;
    return mock;
  }
  return null;
}

async function opInspect(request, root) {
  const maxPages =
    Number.isInteger(request.maxPages) && request.maxPages > 0
      ? request.maxPages
      : MAX_LIST_PAGES;
  return withMcpClient(request, root, async (client, signal, timeoutMs) => {
    const tools = [];
    let cursor;
    let pages = 0;
    const seen = new Set();
    while (true) {
      const params = cursor !== undefined ? { cursor } : undefined;
      const result = await client.listTools(params, { signal, timeout: timeoutMs });
      pages += 1;
      if (Array.isArray(result.tools)) tools.push(...result.tools);
      const next = result.nextCursor;
      if (next === undefined || next === null || next === '') break;
      if (seen.has(next)) {
        throw makeError('PAGINATION_LOOP', `tools/list 返回了重复游标：${next}`);
      }
      seen.add(next);
      if (pages >= maxPages) {
        throw makeError('PAGINATION_LIMIT', `tools/list 超过最大页数：${maxPages}`);
      }
      cursor = next;
    }
    return { tools, pages };
  });
}

function requireTool(request) {
  if (typeof request.tool !== 'string' || !request.tool.trim()) {
    throw makeError('INVALID_REQUEST', '缺少 request.tool');
  }
  return request.tool;
}

async function opInvoke(request, root, calls) {
  const tool = requireTool(request);
  const rawArgs = request.args === undefined ? {} : request.args;
  return withMcpClient(request, root, async (client, signal, timeoutMs) => {
    calls.push({ source: tool, args: cloneArgs(rawArgs) });
    return await client.callTool(
      { name: tool, arguments: rawArgs },
      undefined,
      { signal, timeout: timeoutMs },
    );
  });
}

function collectPerturbInputs(request) {
  let rawInputs;
  if (Array.isArray(request.inputs)) rawInputs = request.inputs;
  else if (Array.isArray(request.cases)) rawInputs = request.cases;
  else if (Array.isArray(request.variants)) {
    const baseline = request.baseline ?? request.base;
    rawInputs = baseline !== undefined ? [baseline, ...request.variants] : request.variants;
  } else if (Array.isArray(request.args)) rawInputs = request.args;
  else if (request.baseline !== undefined || request.base !== undefined) {
    rawInputs = [request.baseline ?? request.base];
  } else {
    rawInputs = [request.args ?? {}];
  }
  return rawInputs.map((item, index) => {
    if (
      item &&
      typeof item === 'object' &&
      !Array.isArray(item) &&
      Object.prototype.hasOwnProperty.call(item, 'args') &&
      Object.keys(item).every((key) => ['args', 'name', 'label', 'id'].includes(key))
    ) {
      return { label: item.name ?? item.label ?? item.id, args: item.args ?? {} };
    }
    return { label: undefined, args: item ?? {} };
  });
}

async function opPerturb(request, root, calls, session) {
  const tool = requireTool(request);
  const inputs = collectPerturbInputs(request);
  const runs = await withMcpClient(request, root, async (client, signal, timeoutMs, transport) => {
    if (session) {
      const { name, version } = client.getServerVersion();
      Object.assign(session, { transport, server: { name, version }, capturedAt: new Date().toISOString() });
    }
    const output = [];
    for (let index = 0; index < inputs.length; index += 1) {
      const { args } = inputs[index];
      calls.push({ source: tool, args: cloneArgs(args) });
      try {
        const value = await client.callTool(
          { name: tool, arguments: args },
          undefined,
          { signal, timeout: timeoutMs },
        );
        output.push({ index, args: cloneArgs(args), value });
      } catch (error) {
        output.push({
          index,
          args: cloneArgs(args),
          value: null,
          error: errorInfo(error),
        });
      }
    }
    return output;
  });
  const baseline = runs[0]?.value ?? (runs[0]?.error ? { error: runs[0].error } : null);
  const comparisons = [];
  for (let index = 1; index < runs.length; index += 1) {
    const current = runs[index].value ?? (runs[index].error ? { error: runs[index].error } : null);
    const diffs = deepDiff(baseline, current);
    comparisons.push({
      index,
      equal: diffs.length === 0,
      paths: [...new Set(diffs.map((item) => item.path))],
      diffs,
    });
  }
  return { runs, comparisons };
}

async function opCompare(request) {
  let left;
  let right;
  if ('left' in request || 'right' in request) {
    left = request.left;
    right = request.right;
  } else if ('a' in request || 'b' in request) {
    left = request.a;
    right = request.b;
  } else if ('expected' in request || 'actual' in request) {
    left = request.expected;
    right = request.actual;
  } else if ('before' in request || 'after' in request) {
    left = request.before;
    right = request.after;
  } else if (Array.isArray(request.values) && request.values.length >= 2) {
    [left, right] = request.values;
  } else {
    throw makeError('INVALID_REQUEST', 'compare 需要 left/right、a/b、expected/actual 或 before/after');
  }
  const diffs = deepDiff(left, right);
  return { equal: diffs.length === 0, diffs };
}

const observationId = id => typeof id === 'string' && /^[\w-][\w.-]*$/.test(id);
const observationFile = (root, id) => path.join(root, 'observations', `${id}.trace.json`);
const digest = raw => createHash('sha256').update(raw).digest('hex');

function observationExperiment(trace, index, sha256) {
  const { node, tool, source, markers } = trace;
  const { input, args, value } = trace.runs[index];
  const expected = markers.map(({ from, to }) => {
    const equals = sourceValue(value, from);
    if (equals === undefined) throw makeError('INVALID_REQUEST', `上游响应没有 ${from}`);
    return { path: to, equals };
  });
  const call = { source, args };
  return { id: `${node.id}-${index}`, node: node.id,
    ...(node.kind === 'object' ? { op: 'resolve', ref: input } : { op: 'search', query: input }),
    observed: { tool, index, markers, sha256 }, mocks: [{ ...call, result: value }], expect: { calls: [call], markers: expected } };
}

// 摘要只关联本地采集批次；可写工作区的内容不能证明服务端身份或防止协同伪造。
// 从独立采集记录重建基线，避免把实验自报的 observed、模拟响应或改写后的断言当作观测。
export async function observationBaselines(root, node) {
  if (!observationId(node.id)) return;
  try {
    let meta = node.observation;
    // 补写业务说明时可能丢失图中的 observation。仅当节点仍独立记录了来源和工具，
    // 且实验锚点与原始采集摘要、后续重建出的完整断言均一致，才接受这种记录。
    if (!meta && node.source && node.upstream_tool && node.evidence?.[0] === `${node.id}-0`) {
      const first = JSON.parse(await fs.readFile(path.join(root, 'experiments', `${node.id}-0.json`), 'utf8'));
      meta = { source:node.source, tool:node.upstream_tool, sha256:first.observed?.sha256 };
    }
    if (!meta?.sha256 || !meta.source || !meta.tool) return;
    const raw = await fs.readFile(observationFile(root, node.id), 'utf8');
    if (digest(raw) !== meta.sha256) return;
    const trace = JSON.parse(raw);
    const { session, runs, markers } = trace;
    if (trace.version !== 1 || !['http', 'stdio'].includes(session.transport) || !session.server?.name
      // MCP ImplementationSchema 要求 version 为字符串，部分上游明确返回空字符串。
      || typeof session.server.version !== 'string' || !Number.isFinite(Date.parse(session.capturedAt))
      || trace.tool !== meta.tool || trace.source !== meta.source || trace.simulated
      || !sameValue(trace.node, { id: node.id, kind: node.kind, type: node.type })
      || !Array.isArray(markers) || !markers.length || !Array.isArray(runs) || runs.length < 2
      || new Set(runs.map(r => r.input)).size !== runs.length
      || runs[0].input !== (node.kind === 'object' ? node.ref : node.query)
      || runs.some((r, i) => !r.value || r.value.isError || r.error || r.simulated || !node.evidence.includes(`${node.id}-${i}`)
        || (i > 0 && sameValue(r.args, runs[0].args)))) return;
    return runs.map((_, index) => observationExperiment(trace, index, meta.sha256));
  } catch {
    // 无法核对时仅取消观测资格，调用、字段与扰动断言仍由回放执行。
  }
}

// 记录上游原始输入输出，生成对象或搜索节点和独立回放。业务字段映射由调用者明确给出。
async function observe(request, root, calls) {
  const { node, source, cases, markers } = request;
  if (!observationId(node?.id) || !['object', 'search'].includes(node.kind) || !node.type || !source
    || !Array.isArray(cases) || cases.length < 2 || !Array.isArray(markers) || !markers.length) {
    throw makeError('INVALID_REQUEST', 'observe 需要 node、source、至少两组 cases 和 markers');
  }
  if ([request, node, ...cases].some(x => x.simulated || x.mocks !== undefined)) {
    throw makeError('INVALID_REQUEST', 'observe 只能用于实际 MCP 调用，模拟实验请另存 simulated:true');
  }
  const key = node.kind === 'object' ? 'ref' : 'query';
  if (cases.some(c => !c[key] || !c.args)) throw makeError('INVALID_REQUEST', `每组需要 ${key} 与 args`);
  if (new Set(cases.map(c => c[key])).size !== cases.length || cases.slice(1).some(c => sameValue(c.args, cases[0].args))) {
    throw makeError('INVALID_REQUEST', '对照需要不同的业务输入和上游实参');
  }
  const session = {};
  const observation = await opPerturb({ transport: request.transport, tool: request.tool,
    timeout_ms: request.timeout_ms, inputs: cases.map(c => ({ args: c.args })) }, root, calls, session);
  // 只保留显式传入的配置名，不能把探针专用环境视作交付配置。
  session.keys = Object.keys(session.transport === 'http' ? request.transport.headers ?? {} : request.transport.env ?? {}).sort();
  const paths = observation.comparisons.flatMap(c => c.paths);
  const runs = observation.runs.map(({ args, value, error }, index) => {
    if (error || value?.isError) throw makeError('UPSTREAM_ERROR', `上游对照组 ${index} 调用失败：${JSON.stringify(error ?? value)}`);
    return { input: cases[index][key], args, value };
  });
  const trace = { version: 1, session, tool: request.tool, source, node: { id: node.id, kind: node.kind, type: node.type }, markers, runs };
  const raw = JSON.stringify(trace) + '\n';
  const sha256 = digest(raw);
  const experiments = runs.map((_, index) => observationExperiment(trace, index, sha256));
  const graphPath = path.join(root, 'business.dag.json');
  const graph = await pathExists(graphPath) ? JSON.parse(await fs.readFile(graphPath, 'utf8')) : { nodes: [] };
  const evidence = experiments.map(exp => exp.id);
  const dir = path.join(root, 'experiments');
  await fs.mkdir(dir, { recursive: true });
  await fs.mkdir(path.join(root, 'observations'), { recursive: true });
  await fs.writeFile(observationFile(root, node.id), raw);
  for (const experiment of experiments) {
    await fs.writeFile(path.join(dir, `${experiment.id}.json`), JSON.stringify(experiment, null, 2) + '\n');
  }
  const result = { dependsOn: [], ...node, [key]: cases[0][key], examples: cases.map(c => c[key]), evidence,
    observation: { tool: request.tool, source, sha256, paths: [...new Set(paths)] } };
  graph.nodes = [...graph.nodes.filter(n => n.id !== node.id), result];
  await fs.writeFile(graphPath, JSON.stringify(graph, null, 2) + '\n');
  return result;
}

async function opResolve(request, root, calls) {
  const timeoutMs = normalizeTimeout(request.timeout_ms);
  const mockMode = request.mocks !== undefined;
  if (mockMode && !Array.isArray(request.mocks)) {
    throw makeError('INVALID_REQUEST', 'request.mocks 必须是数组');
  }
  const mockStates = mockMode ? createMockState(request.mocks) : null;
  const sessions = new Map();
  let adapterPromise;
  let gatewayPromise;
  let adapterDirPromise;

  async function getAdapter() {
    if (!adapterPromise) adapterPromise = loadAdapterModule(root);
    return await adapterPromise;
  }

  async function getGateway() {
    if (!gatewayPromise) {
      if (!adapterDirPromise) adapterDirPromise = findAdapterDir(root);
      gatewayPromise = loadGateway(await adapterDirPromise, root);
    }
    return await gatewayPromise;
  }

  async function getSession(transport, signal) {
    const key = JSON.stringify(transport);
    let entry = sessions.get(key);
    if (!entry) {
      const client = new Client({ name: 'asg-probe', version: '0.1.0' });
      const clientTransport = createClientTransport(transport);
      clientTransport.stderr?.resume();
      entry = { client, transport: clientTransport, ready: null };
      sessions.set(key, entry);
      entry.ready = client.connect(clientTransport, { signal, timeout: timeoutMs });
      entry.ready.catch(() => {});
    }
    await entry.ready;
    return entry;
  }

  async function handleCall(sourceValue, rawArgs, callOptions, overallSignal) {
    const source = String(sourceValue);
    const recordedArgs = cloneArgs(rawArgs);
    calls.push({ source, args: cloneArgs(recordedArgs) });

    const externalSignal = callOptions?.signal;
    const signal =
      externalSignal && typeof externalSignal.addEventListener === 'function'
        ? AbortSignal.any([overallSignal, externalSignal])
        : overallSignal;

    if (mockMode) {
      const mock = pickMock(mockStates, source, recordedArgs);
      if (!mock) {
        throw makeError(
          'MOCK_NOT_FOUND',
          `没有匹配的 mock：source=${source} args=${JSON.stringify(recordedArgs)}`,
        );
      }
      if (mock.error !== undefined && mock.error !== null) {
        throw injectedError(mock.error);
      }
      return mock.result;
    }

    const gateway = await getGateway();
    const sourceConfig = gateway.sources[source];
    const override = request.transports?.[source];
    if (!sourceConfig && !override) {
      throw makeError('SOURCE_NOT_FOUND', `gateway.yaml 中不存在来源：${source}`);
    }
    if (sourceConfig && typeof sourceConfig !== 'object') {
      throw makeError('GATEWAY_INVALID', `来源 ${source} 的配置必须是对象`);
    }
    const transportRaw = override ?? sourceConfig?.transport;
    if (!transportRaw) {
      throw makeError('SOURCE_CONFIG_INVALID', `来源 ${source} 缺少 transport 配置`);
    }
    const taskTimer = normalizeTimeout(request.timeout_ms);
    const callTimeout = normalizeTimeout(sourceConfig?.timeout_ms, taskTimer);
    const normalized = normalizeTransport(transportRaw, root);
    const entry = await getSession(normalized, signal);
    const toolName = sourceConfig?.tool ?? source;
    if (typeof toolName !== 'string' || !toolName) {
      throw makeError('GATEWAY_INVALID', `来源 ${source} 的 tool 无效`);
    }
    return await entry.client.callTool(
      { name: toolName, arguments: rawArgs ?? {} },
      undefined,
      { signal, timeout: callTimeout },
    );
  }

  let currentSignal;
  const ctx = {
    mcp: {
      call: (source, args, options) =>
        handleCall(source, args, options, currentSignal),
    },
  };

  let value = null;
  let failure = null;
  try {
    value = await withTimeout(timeoutMs, async (signal) => {
      currentSignal = signal;
      try {
        const { module } = await getAdapter();
        if (request.query !== undefined) {
          const runtime = module.engine?.runtime;
          if (!runtime || typeof runtime.search !== 'function') {
            throw makeError('ENGINE_SEARCH_MISSING', '适配器未导出 engine.runtime.search');
          }
          const provided = {
            ...(request.options && typeof request.options === 'object' ? request.options : {}),
            ...(request.searchOptions && typeof request.searchOptions === 'object'
              ? request.searchOptions
              : {}),
          };
          const recallLimit =
            request.recallLimit ?? request.limit ?? provided.recallLimit ?? 10;
          return await runtime.search(
            request.query,
            { ...provided, recallLimit, signal },
            ctx,
          );
        }
        if (request.ref === undefined) {
          throw makeError('INVALID_REQUEST', 'resolve 需要 ref 或 query');
        }
        if (typeof module.resolve !== 'function') {
          throw makeError('ADAPTER_RESOLVE_MISSING', '适配器未导出 resolve');
        }
        return await module.resolve(
          adapterAddress(request.ref),
          { signal },
          ctx,
        );
      } catch (error) {
        failure = errorInfo(error);
        return null;
      }
    });
  } catch (error) {
    failure = errorInfo(error);
    value = null;
  } finally {
    currentSignal = undefined;
    await Promise.allSettled(
      [...sessions.values()].map((entry) => closeSession(entry)),
    );
  }
  if (failure) {
    return { value: null, calls, error: failure };
  }
  return { value: value === undefined ? null : value, calls };
}

/**
 * 运行一次黑盒探针。
 * @param {Record<string, unknown>} request
 * @param {string} [cwd]
 * @returns {Promise<{value: unknown, calls: Array<{source: string, args: unknown}>, error?: {code: string|number, message: string}}>}
 */
export async function probe(request, cwd = process.cwd()) {
  const calls = [];
  const root = path.resolve(cwd || process.cwd());
  try {
    if (!request || typeof request !== 'object' || Array.isArray(request)) {
      throw makeError('INVALID_REQUEST', 'request 必须是对象');
    }
    switch (request.op) {
      case 'inspect':
        return { value: await opInspect(request, root), calls };
      case 'invoke':
        return { value: await opInvoke(request, root, calls), calls };
      case 'perturb':
        return { value: await opPerturb(request, root, calls), calls };
      case 'observe':
        return { value: await observe(request, root, calls), calls };
      case 'compare':
        return { value: await opCompare(request), calls };
      case 'search':
      case 'resolve': {
        const result = await opResolve(request, root, calls);
        return result;
      }
      default:
        throw makeError('INVALID_OP', `不支持的 op：${String(request.op)}`);
    }
  } catch (error) {
    return { value: null, calls, error: errorInfo(error) };
  }
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : '';
if (invokedPath && fileURLToPath(import.meta.url) === invokedPath) {
  const input = process.argv[2];
  if (!input) {
    process.stderr.write("用法：node factory/probe.mjs '<JSON>'\n");
    process.exitCode = 2;
  } else {
    let request;
    try {
      request = JSON.parse(input);
    } catch (error) {
      process.stderr.write(`JSON 解析失败：${error.message}\n`);
      process.exitCode = 2;
    }
    if (request !== undefined) {
      const result = await probe(request, process.cwd());
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    }
  }
}
