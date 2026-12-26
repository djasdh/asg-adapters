import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parse } from 'yaml';
import { checkAdapterId, checkDeployment, dependencyOrder, businessOrder, verifyBusiness } from './dag.mjs';
import { diagnostics } from './diagnostics.mjs';
import { gatewayRules, gatewayManifest, gatewaySources, gatewayEntry } from './gateway-check.mjs';
import { businessQuality, coverage, objectQuality, searchQuality } from './quality.mjs';
import { checkRoundtrip, roundtrip } from './roundtrip.mjs';
import { checkStep } from './pack.mjs';
import { loadAdapterModule, probe } from './probe.mjs';
import { bindingDiff } from './contrast.mjs';
import { inspectRuntime } from './runtime.mjs';

const files = {
  task: 'task.json', deployment: 'deployment.json', dependency: 'dependency.dag.json',
  business: 'business.dag.json', manifest: 'adapter/asg-extension.json',
  config: 'adapter/gateway.yaml', entry: 'adapter/index.mjs', readme: 'adapter/README.md',
};
const record = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const list = v => Array.isArray(v) ? v : [];
const onFile = (add, file) => (code, path, message) => add(code, file, path, message);
const prerequisites = { ...files, module:files.entry, resolver:files.entry, ordered:files.business,
  sources:files.config, gateway:'ASG_GATEWAY_ROOT' };
const buildInputs = new Set(['task','deployment','dependency']);

function dependencyCheck({ cwd, dependency, deployment, plan }, { add }) {
  const issue = onFile(add, files.dependency);
  const remote = typeof deployment?.fullyRemote === 'boolean' ? deployment.fullyRemote : undefined;
  plan.dependencyOrder = dependencyOrder(dependency, remote, issue);
  const nodes = list(dependency.nodes);
  if (Array.isArray(dependency.nodes) && !nodes.length) issue('DEPENDENCY_EMPTY', 'nodes', '依赖图不能为空');
  else if (nodes.length && remote === false && !nodes.some(n => n?.kind === 'local')) issue('LOCAL_ENTRY_MISSING', 'nodes', '依赖图缺少本地入口');
  if (remote === false && nodes.some(n => n?.kind === 'local') && !nodes.some(n => list(n?.steps).some(s => s?.op === 'assemble'))) {
    issue('ASSEMBLE_MISSING', 'nodes', '本地运行包缺少 assemble 步骤');
  }
  for (const [i, n] of nodes.entries()) {
    const path = `nodes[${i}].steps`;
    if (n?.steps !== undefined && !Array.isArray(n.steps)) issue('STEPS_INVALID', path, '构建步骤应为数组');
    for (const [j, step] of list(n?.steps).entries()) {
      checkStep(step, (field, message) => issue('STEP_INVALID', `${path}[${j}].${field}`, message), cwd);
    }
  }
}

function businessCheck(ctx, { add }) {
  const { task, business, strict, plan } = ctx;
  const issue = onFile(add, files.business);
  const nodes = list(business.nodes);
  let ordered = true;
  plan.businessOrder = businessOrder(business, task?.adapterId, (...args) => { ordered = false; issue(...args); });
  if (Array.isArray(business.nodes) && !nodes.length) issue('BUSINESS_EMPTY', 'nodes', '业务图不能为空');
  else if (ordered) ctx.ordered = true;
  if (!strict) return;
  businessQuality(business, task?.adapterId, add);
  for (const [i, n] of nodes.entries()) {
    if (n?.roundtrip === undefined) continue;
    const path = `nodes[${i}].roundtrip`;
    if (n.kind !== 'object' || !record(n.roundtrip)) issue('ROUNDTRIP_INVALID', path, '只有对象节点可配置成员冷读');
    else checkRoundtrip(n.roundtrip, (key, message) => issue('ROUNDTRIP_INVALID', `${path}.${key}`, message));
  }
}

function manifestCheck({ manifest, task, strict }, { add }) {
  const issue = onFile(add, files.manifest);
  if (task && manifest.id !== task.adapterId) issue('MANIFEST_ID_MISMATCH', 'id', '与 task.json.adapterId 不一致');
  if (manifest.entry !== 'index.mjs') issue('ENTRY_MISMATCH', 'entry', '入口必须是 index.mjs');
  if (!list(manifest.services).includes('mcp')) issue('MCP_SERVICE_MISSING', 'services', '需要声明 mcp 服务');
  if (Array.isArray(manifest.provides) && manifest.provides.includes('search') !== Boolean(list(manifest.search_engines).length)) {
    issue('SEARCH_DECLARATION_MISMATCH', 'search_engines', 'provides 与 search_engines 不一致');
  }
  if (strict) objectQuality(manifest, task?.adapterId, add);
}

function bindingsCheck(ctx, { add }) {
  const { task, config, deployment } = ctx;
  const sources = config.search?.sources;
  const issue = onFile(add, files.config);
  const id = task?.adapterId;
  if (!record(sources) || !Object.keys(sources).length) issue('SOURCES_MISSING', 'search.sources', '需要非空来源映射');
  const declared = config.extensions?.[id]?.mcp_sources;
  if (id && !Array.isArray(declared)) issue('ALLOWLIST_MISSING', `extensions.${id}.mcp_sources`, '需要来源键数组');
  if (!record(sources)) return;
  ctx.sources = sources;
  if (Array.isArray(declared)) {
    const path = `extensions.${id}.mcp_sources`;
    for (const [i, key] of declared.entries()) {
      if (!Object.hasOwn(sources, key) || declared.indexOf(key) !== i) issue('SOURCE_UNDECLARED', `${path}[${i}]`, `来源未定义或重复：${key}`);
    }
    for (const key of Object.keys(sources)) if (!declared.includes(key)) issue('SOURCE_NOT_ALLOWED', path, `缺少来源 ${key}`);
  }
  let local = false, complete = true;
  for (const [key, source] of Object.entries(sources)) {
    const path = `search.sources.${key}`, t = source?.transport;
    if ((!ctx.gateway || !task) && (source?.type !== 'mcp' || source.adapter_only !== true || !source.tool)) {
      issue('SOURCE_INVALID', path, '需要 type:mcp、adapter_only:true 和 tool');
    }
    if (t?.type === 'http') {
      if (t.runtime !== undefined) issue('HTTP_RUNTIME_INVALID', `${path}.transport.runtime`, '托管 HTTP 不使用本地运行包');
      const url = typeof t.url === 'string' && URL.parse(t.url);
      if (!url || !['http:', 'https:'].includes(url.protocol) || /^(localhost|127\.|0\.0\.0\.0|\[::1\])/.test(url.hostname)) {
        issue('HTTP_URL_INVALID', `${path}.transport.url`, '需要托管 HTTP(S) 地址，本地 HTTP 须桥接到 stdio');
      }
    } else if (t?.type === 'stdio' && t.runtime === 'upstream' && !t.command) {
      local = true;
      for (const key of Object.keys(t)) if (!['type','runtime','env'].includes(key)) {
        issue('RUNTIME_OVERRIDE', `${path}.transport.${key}`, '运行包启动参数应在 assemble 声明');
      }
      if (t.env !== undefined && !record(t.env)) issue('ENV_INVALID', `${path}.transport.env`, '需要环境变量映射');
    } else {
      complete = false;
      issue('LOCAL_TRANSPORT_INVALID', `${path}.transport`, '本地来源须使用 stdio + runtime: upstream');
    }
  }
  if (complete && Object.keys(sources).length && deployment?.fullyRemote === local) issue('DEPLOYMENT_MISMATCH', 'search.sources', 'fullyRemote 与实际绑定不符');
}

async function observations(ctx, { add }) {
  const { business, sources, cwd, strict } = ctx;
  for (const [i, node] of list(business.nodes).entries()) {
    if (!node) continue;
    const binding = node.observation ?? (node.source && node.upstream_tool && node.evidence?.[0] === `${node.id}-0`
      ? { source:node.source, tool:node.upstream_tool } : null);
    if (!binding) continue;
    const source = sources[binding.source];
    if (!source || source.tool !== binding.tool) {
      add('OBSERVATION_SOURCE_MISMATCH', files.business, `nodes[${i}].observation`, `${node.id} 绑定的工具与黑盒观测不符`);
    } else if (strict && /^[\w-][\w.-]*$/.test(node.id)) {
      let trace;
      try { trace = JSON.parse(await readFile(join(cwd,'observations',`${node.id}.trace.json`), 'utf8')); }
      catch (e) { if (e.code === 'ENOENT' || e instanceof SyntaxError) continue; throw e; }
      const diff = trace?.session && source.transport && bindingDiff(trace.session, source.transport);
      if (diff) ctx.gaps.push({ nodeId:node.id, code:'OBSERVATION_TRANSPORT_MISMATCH', ...diff });
    }
  }
}

async function replayCheck(ctx, { add, unknown }) {
  const { cwd, strict, task, sources, gaps } = ctx;
  const replay = await verifyBusiness(cwd, task.adapterId, async (request, base) => {
    const trace = await probe(request, base ?? cwd);
    for (const call of trace.calls ?? []) {
      if (sources && !Object.hasOwn(sources, call.source)) throw Error(`未授权来源：${call.source}`);
    }
    return trace;
  }, { strict, snapshot:{manifest:ctx.manifest, business:ctx.business, order:ctx.plan.businessOrder} });
  for (const gap of gaps) {
    replay.unknown.push(gap);
    const node = replay.nodes.find(n => n.id === gap.nodeId);
    if (node?.status === 'passed') node.status = 'unknown';
    if (replay.status === 'passed') replay.status = 'unknown';
  }
  for (const {code, experimentId, nodeId, path, message, ...details} of replay.issues) {
    add(code, experimentId ? `experiments/${experimentId}.json` : files.business, path ?? nodeId ?? '', message,
      experimentId ? {experimentId, nodeId, ...details} : details);
  }
  unknown.push(...replay.nodes.filter(n => n.status === 'unknown').map(n => n.id));
  ctx.replay = replay;
}

// 规则只声明输入，不分“生产用”和“验收用”。缺少某个文件只阻塞依赖它的规则。
export const rules = [
  ['task', ['task'], ({task}, d) => checkAdapterId(task.adapterId, onFile(d.add, files.task))],
  ['deployment', ['deployment'], ({deployment, plan}, d) => {
    checkDeployment(deployment, onFile(d.add, files.deployment));
    plan.fullyRemote = deployment.fullyRemote;
  }],
  ['dependency', ['dependency'], dependencyCheck],
  ['business', ['business'], businessCheck],
  ['manifest', ['manifest'], manifestCheck],
  ['bindings', ['config'], bindingsCheck],
  ['coverage', ['business','manifest'], ({manifest,business},d) => coverage(manifest, business, d.add)],
  ['observations', ['business','sources'], observations],
  ['gatewayManifest', ['gateway','manifest'], (ctx,d) => {
    ctx.parsed = gatewayManifest(ctx.gateway, ctx.manifest, d.add);
  }],
  ['gatewaySources', ['gateway','config','task'], (ctx,d) => {
    ctx.projected = gatewaySources(ctx.gateway, ctx.config, ctx.task.adapterId, d.add);
  }],
  ['entry', ['entry'], async (ctx,d) => {
    try {
      const { module } = await loadAdapterModule(ctx.cwd);
      ctx.module = module;
      if (typeof module.resolve !== 'function') d.add('RESOLVE_MISSING', files.entry, 'resolve', '需要导出 resolve 函数');
      else ctx.resolver = true;
    } catch (e) { d.add('ENTRY_INVALID', files.entry, '', e.message); }
  }],
  ['gatewayEntry', ['gateway','module'], gatewayEntry],
  ['replay', ['task','ordered','manifest','resolver'], replayCheck],
  ['readme', ['readme'], ({readme},d) => {
    if (!readme.trim()) d.add('README_EMPTY', files.readme, '', '需要使用说明');
  }],
];

export async function preflight(cwd, { gateway = process.env.ASG_GATEWAY_ROOT, strict = true, build = false } = {}) {
  const d = diagnostics();
  const ctx = { cwd, strict, plan:{}, gaps:[] };
  for (const [key, file] of Object.entries(files)) {
    if (build && !buildInputs.has(key) && key !== 'config') continue;
    try {
      const raw = await readFile(join(cwd, file), 'utf8');
      const value = key === 'config' ? parse(raw) : file.endsWith('.json') ? JSON.parse(raw) : raw;
      if (key !== 'entry' && key !== 'readme' && !record(value)) d.add('DOCUMENT_INVALID', file, '', '需要对象');
      else ctx[key] = value;
    } catch (e) {
      if (e.code === 'ENOENT') continue;
      d.add(key === 'config' ? 'INVALID_YAML' : 'INVALID_JSON', file, '', e.message);
    }
  }
  if (gateway && (ctx.config || ctx.manifest || ctx.entry !== undefined)) {
    try { ctx.gateway = await gatewayRules(gateway); }
    catch (e) { d.add('GATEWAY_UNAVAILABLE', 'ASG_GATEWAY_ROOT', '', `请提供已编译的 ASG：${e.message}`); }
  }
  const ran = [];
  for (const [name, needs, run] of rules) {
    const missing = needs.filter(key => ctx[key] === undefined);
    if (missing.length) {
      const waiting = missing.length > 1 ? missing.filter(k => k !== 'gateway') : missing;
      if (!build || buildInputs.has(name)) d.block(name, waiting.map(key => prerequisites[key] ?? key));
      continue;
    }
    ran.push(name);
    await run(ctx, d);
  }
  const report = { ...d.result(), ran };
  if (ctx.replay) {
    const evidence = ctx.replay.nodes.flatMap(n => n.evidence);
    const sum = key => evidence.reduce((n,e) => n + (e[key] ?? 0), 0);
    report.replay = { baselines:evidence.filter(e => e.baseline === 'passed').length,
      perturbations:sum('perturbations'), sourceProbes:sum('sourceProbes'), skippedMarkers:sum('skippedMarkers') };
  }
  return { ...ctx, report };
}

// 只检查真正安装后才有的事实。声明的规则已在预检执行，实际投影和运行包需再次核实。
export async function installedChecks(ctx, installed, scratch) {
  const { strict, cwd, task, manifest, business } = ctx;
  const d = diagnostics();
  const roundtrips = [];
  if (strict) {
    searchQuality(manifest, installed.capabilities, d.add);
    for (const [i, node] of business.nodes.entries()) {
      if (node.roundtrip === undefined) continue;
      const result = await roundtrip({ ...node.roundtrip, ref:node.ref }, cwd, task, manifest);
      roundtrips.push({ node:node.id, ...result });
      if (result.status === 'failed') d.add('ROUNDTRIP_FAILED', files.business, `nodes[${i}].roundtrip`, `集合成员冷读反例 ${node.id}：${JSON.stringify(result)}`);
    }
  }
  const { inspections } = await inspectRuntime(installed.sources, scratch, d, installed.ack.missing?.credentials);
  for (const item of installed.smoke) {
    if (item.status === 'error') d.add('SMOKE_FAILED', 'report.json', `gateway.smoke.${item.id}`, `正式调用失败：${item.message}`);
  }
  return { roundtrips, inspections, diagnostics:d.result() };
}
