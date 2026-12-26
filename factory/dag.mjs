import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isDeepStrictEqual as equal } from 'node:util';
import { observationBaselines } from './probe.mjs';
import { matchesRef } from './quality.mjs';
import { at, checkMappings, markerDifferences, display, outputParts } from './perturbation.mjs';

const string = s => typeof s === 'string' && s.trim() !== '';
const record = v => v !== null && typeof v === 'object' && !Array.isArray(v);
function requireThat(ok, code, message) {
  if (!ok) throw Object.assign(Error(`${code}: ${message}`), { code });
}

function checkRef(ref, owner) {
  requireThat(string(ref) && /^[^@\0]+@[^\0]+$/.test(ref), 'INVALID_REF', `无效对象引用 ${ref}`);
  if (owner) requireThat(ref.startsWith(`${owner}@`), 'REF_OWNER_MISMATCH', `${ref} 不属于 ${owner}`);
}

// 两张图共享拓扑排序；对象 links 不是依赖边，允许反向引用。
function order(graph, validate, issue) {
  if (!Array.isArray(graph?.nodes)) { issue('GRAPH_INVALID', 'nodes', '缺少 nodes'); return []; }
  const nodes = new Map(), children = new Map(), pending = new Map();
  for (const [i, node] of graph.nodes.entries()) {
    const path = `nodes[${i}]`;
    if (!record(node)) { issue('NODE_INVALID', path, '需要节点对象'); continue; }
    if (!string(node.id)) issue('NODE_INVALID', `${path}.id`, '需要非空节点 ID');
    const deps = Array.isArray(node.dependsOn) ? node.dependsOn : [];
    if (!Array.isArray(node.dependsOn) || !deps.every(string) || new Set(deps).size !== deps.length) {
      issue('NODE_INVALID', `${path}.dependsOn`, '需要无重复的依赖 ID 数组');
    }
    validate(node, path);
    if (!string(node.id)) continue;
    if (nodes.has(node.id)) { issue('DUPLICATE_NODE_ID', `${path}.id`, node.id); continue; }
    nodes.set(node.id, { path, deps: new Set(deps.filter(string)) });
    children.set(node.id, []);
    pending.set(node.id, 0);
  }
  for (const [id, { path, deps }] of nodes) {
    for (const dep of deps) {
      if (!nodes.has(dep)) { issue('MISSING_DEPENDENCY', `${path}.dependsOn`, `${id} 依赖 ${dep}`); continue; }
      pending.set(id, pending.get(id) + 1);
      children.get(dep).push(id);
    }
  }
  const sorted = [...nodes.keys()].filter(id => !pending.get(id));
  for (const id of sorted) {
    for (const child of children.get(id)) {
      pending.set(child, pending.get(child) - 1);
      if (!pending.get(child)) sorted.push(child);
    }
  }
  if (sorted.length !== nodes.size) issue('CYCLE', 'nodes', `无法排序：${[...nodes.keys()].filter(k => pending.get(k)).join(', ')}`);
  return sorted;
}

function fail(code, path, message) { requireThat(false, code, `${path}: ${message}`); }

export function businessOrder(graph, adapterId, issue = fail) {
  return order(graph, (n, path) => {
    if (!['search', 'object'].includes(n.kind)) issue('INVALID_BUSINESS_KIND', `${path}.kind`, '需要 search 或 object');
    if (!string(n.type)) issue('NODE_INVALID', `${path}.type`, `${n.id} 缺少 type`);
    if (n.kind === 'object') {
      try { checkRef(n.ref, adapterId); } catch (e) { issue(e.code, `${path}.ref`, e.message); }
    } else if (n.kind === 'search' && !string(n.query)) issue('NODE_INVALID', `${path}.query`, `${n.id} 缺少 query`);
    const ids = n.evidence ?? [];
    if (!Array.isArray(ids) || !ids.every(x => string(x) && /^[\w-][\w.-]*$/.test(x)) || new Set(ids).size !== ids.length) {
      issue('INVALID_EVIDENCE_ID', `${path}.evidence`, `${n.id} 实验 ID 非法或重复`);
    }
  }, issue);
}

export function checkAdapterId(id, issue = fail) {
  if (!string(id) || !/^[a-z0-9][a-z0-9._-]{1,62}[a-z0-9]$/.test(id) || ['web', 'file'].includes(id)) {
    issue('INVALID_ADAPTER_ID', 'adapterId', `无效的适配器 ID：${id}`);
  }
}

export function checkDeployment(deployment, issue = fail) {
  if (deployment?.fullyRemote === null) issue('DEPLOYMENT_UNDECIDED', 'fullyRemote', '是否完全远端尚未确定');
  else if (typeof deployment?.fullyRemote !== 'boolean') issue('DEPLOYMENT_INVALID', 'fullyRemote', 'fullyRemote 必须是布尔值');
}

export function dependencyOrder(graph, remote, issue = fail) {
  return order(graph, (n, path) => {
    if (!['remote', 'local', 'build', 'asset', 'external'].includes(n.kind)) issue('INVALID_DEPENDENCY_KIND', `${path}.kind`, `非法依赖类型：${n.kind}`);
    else if (remote && n.kind !== 'remote') issue('NOT_FULLY_REMOTE', `${path}.kind`, `${n.id} 需要本地部署`);
  }, issue);
}

export function validateGraphs({ dependency, business, deployment, adapterId }) {
  checkAdapterId(adapterId);
  checkDeployment(deployment);
  return { fullyRemote: deployment.fullyRemote, dependencyOrder: dependencyOrder(dependency, deployment.fullyRemote),
    businessOrder: businessOrder(business, adapterId) };
}

async function read(path) {
  try { return JSON.parse(await readFile(path, 'utf8')); }
  catch (e) {
    if (e.code === 'ENOENT') e.code = 'FILE_MISSING';
    if (e instanceof SyntaxError) e.code = 'INVALID_JSON';
    throw e;
  }
}

function validateExperiment(exp, node, id, adapterId) {
  const object = node.kind === 'object';
  const input = object ? exp.ref : exp.query;
  if (object) checkRef(input, adapterId);
  requireThat(exp.id === id && exp.node === node.id && exp.op === (object ? 'resolve' : 'search') && string(input)
    && (input === (object ? node.ref : node.query) || Array.isArray(node.examples) && node.examples.includes(input)),
  'EXPERIMENT_INVALID', `${id} 的身份或输入与节点 ${node.id} 不符`);
  requireThat(Array.isArray(exp.mocks) && exp.mocks.every(m => string(m.source) && record(m.args) && ('result' in m || 'error' in m))
    && Array.isArray(exp.expect?.calls) && (exp.expect.error || exp.expect.markers?.length && exp.expect.calls.length),
  'EXPERIMENT_INVALID', `${id} 缺少回放、调用或断言`);
  if (exp.observed?.markers !== undefined) {
    requireThat(Array.isArray(exp.observed.markers) && exp.observed.markers.every(m => string(m?.from) && string(m.to)
      && (m.perturb === undefined || typeof m.perturb === 'boolean')), 'EXPERIMENT_INVALID', `${id} 的直映字段声明无效`);
  }
  for (const variant of exp.perturbations ?? []) {
    requireThat(record(variant.expect) && record(variant.set) && Object.keys(variant.set).length === 1,
      'EXPERIMENT_INVALID', '每个对照只能改变一个变量，且需要 expect');
  }
}

function checkValue(value, node, { types, adapterId, strict }, issue) {
  function checkTarget(ref, field, allowed = types) {
    try { checkRef(ref, strict ? adapterId : undefined); }
    catch (e) { issue(e.code, e.message, field); return; }
    if (strict && !allowed.some(type => matchesRef(ref, adapterId, type))) {
      issue('REF_TYPE_MISMATCH', `${field} 需要指向已声明的 ${allowed.join('/')}，实际 ${ref}`, field);
    }
  }
  if (node.kind === 'search') {
    requireThat(value?.ok === true && Array.isArray(value.results), 'OUTPUT_INVALID', '搜索失败或缺少 results');
    for (const [i, item] of value.results.entries()) {
      checkTarget(item?.ref, `results[${i}].ref`, [node.type]);
      if (!string(item?.text)) issue('OUTPUT_INVALID', '候选缺少 text', `results[${i}].text`);
    }
    return;
  }
  if (!types.includes(value?.type)) issue('ASG_TYPE_UNDECLARED', value?.type);
  if (value?.type !== node.type) issue('ASG_TYPE_MISMATCH', `期望 ${node.type}，实际 ${value?.type}`);
  if (value?.data === undefined) issue('OUTPUT_INVALID', '缺少 data', 'data');
  if (!record(value)) return;
  if (value.version !== undefined && !string(value.version)) issue('OUTPUT_INVALID', '版本无效', 'version');
  if (value.links !== undefined && !record(value.links)) issue('OUTPUT_INVALID', 'links 必须为对象', 'links');
  function checkLink(link, field) {
    checkTarget(link?.ref, `${field}.ref`);
    if (link?.version !== undefined && !string(link.version) || link?.text !== undefined && typeof link.text !== 'string') {
      issue('OUTPUT_INVALID', `${field} 关联对象格式无效`, field);
    }
  }
  for (const [key, link] of Object.entries(record(value.links) ? value.links : {})) {
    if (strict && !/^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/.test(key)) issue('INVALID_RELATION', `links.${key} 需要小写蛇形关系名`, `links.${key}`);
    checkLink(link, `links.${key}`);
  }
  if (value.type === 'collection') {
    requireThat(Array.isArray(value.data?.items), 'OUTPUT_INVALID', '集合缺少 data.items');
    for (const [i, item] of value.data.items.entries()) checkLink(item, `data.items[${i}]`);
  } else if (strict && Array.isArray(value.data?.items)) {
    for (const [i, item] of value.data.items.entries()) {
      if (record(item) && Object.hasOwn(item, 'ref')) checkLink(item, `data.items[${i}]`);
    }
  }
}

function checkMarkers(value, expect, issue, observed) {
  for (const marker of expect.markers ?? []) {
    const actual = at(value, outputParts(marker.path));
    requireThat(['exists', 'equals', 'contains'].some(k => k in marker), 'EXPERIMENT_INVALID', `缺少字段断言：${marker.path}`);
    if ('equals' in marker) {
      const source = observed?.markers?.find(m => m.to === marker.path);
      for (const difference of markerDifferences(marker, actual, source?.from)) {
        issue('MARKER_MISMATCH', '字段值与预期不符', difference.output, difference);
      }
    }
    if ('exists' in marker && marker.exists !== (actual !== undefined)
      || 'contains' in marker && !(typeof actual === 'string' && actual.includes(marker.contains))) {
      const { path:output, ...expected } = marker;
      issue('MARKER_MISMATCH', '字段与断言不符', output, { output, expected, actual:display(actual) });
    }
  }
}

// 每次对照独立收集问题，候选来源试验不污染正式反例，也不因一条扰动失败中止其他字段。
async function replayOnce(input, expect, node, context, change) {
  const issues = [];
  const issue = (code, message, path, details) => issues.push({code, message, path, ...details});
  try {
    const request = { op:input.op, mocks:structuredClone(input.mocks) };
    if (node.kind === 'object') request.ref = input.ref;
    else request.query = input.query;
    change?.(request.mocks);
    const { calls, value, error } = await context.probe(request, context.cwd);
    const failure = error ?? (node.kind === 'search' && value?.ok === false
      ? { code:value.error?.code ?? value.error?.kind, message:value.error?.message } : undefined);
    const actual = calls.map(({ source, args }) => ({ source, args }));
    if (!equal(actual, expect.calls)) issue('CALL_MISMATCH', '调用来源或实参与预期不符', 'calls', {expected:expect.calls,actual});
    if (expect.error) {
      const { code, message, messageIncludes } = expect.error;
      if (!failure || failure.code !== code || message !== undefined && failure.message !== message
        || messageIncludes && !failure.message?.includes(messageIncludes)) {
        issue('ERROR_MISMATCH', `期望 ${code}，实际 ${failure?.code}`, 'error', {expected:expect.error,actual:display(failure)});
      }
      return { value:{error:failure}, issues };
    }
    requireThat(!error, 'UNEXPECTED_ERROR', error?.message);
    checkValue(value, node, context, issue);
    checkMarkers(value, expect, issue, input.observed);
    return { value, issues };
  } catch (e) {
    issue(e.code ?? 'PROBE_FAILED', e.message);
    return { issues };
  }
}

async function replay(exp, node, context, add, stats) {
  const run = (input, expect, change) => replayOnce(input, expect, node, context, change);
  const baseline = await run(exp, exp.expect);
  stats.baseline = baseline.issues.length ? 'failed' : 'passed';
  stats.perturbations = stats.sourceProbes = stats.skippedMarkers = 0;
  for (const {code,message,path,...details} of baseline.issues) {
    add(code,message,path,{phase:'baseline',baseline:'failed',...details});
  }
  if (baseline.issues.length) return;
  const issue = (code,message,path,details) => add(code,message,path,{phase:'perturbation',baseline:'passed',...details});
  await checkMappings(exp, {run, issue, stats, strict:context.strict});
  for (const { set, expect } of exp.perturbations ?? []) {
    const input = structuredClone(exp);
    const [[path, replacement]] = Object.entries(set);
    const info = {declaredSource:path,injected:replacement};
    try {
      const parts = outputParts(path);
      info.original = display(at(exp,parts));
      if (path === 'ref' || path === 'query') {
        if (path === 'ref') checkRef(replacement, context.adapterId);
        input[path] = replacement;
        // 先让新请求取到原响应，再单独比较它发出的实参。
        for (const mock of input.mocks) delete mock.args;
      } else {
        const field = parts.pop(), parent = at(input, parts);
        requireThat(parts[0] === 'mocks' && parent && Object.hasOwn(parent, field), 'EXPERIMENT_INVALID', path);
        parent[field] = replacement;
      }
    } catch (e) {
      issue(e.code ?? 'EXPERIMENT_INVALID', e.message, path, info);
      continue;
    }
    const {value,issues} = await run(input, { calls: exp.expect.calls, ...expect });
    stats.perturbations++;
    for (const {code,message,path:field,...details} of issues) issue(code,message,field,{...details,...info});
    const changed = !equal(baseline.value,value);
    if (changed !== (expect.changed ?? true)) issue('PERTURBATION_UNDETECTED', '输出变化与预期不符', path,
      {...info,expected:expect.changed ?? true,actual:changed});
  }
}

// 回放通过仅代表复现了给定样本；实际网关调用另记在 gateway.smoke。
export async function verifyBusiness(cwd, adapterId, probe, { strict = true, snapshot } = {}) {
  const report = { adapterId, status: 'failed', issues: [], unknown: [], nodes: [] };
  try {
    const manifest = snapshot?.manifest ?? await read(join(cwd, 'adapter/asg-extension.json'));
    if (!snapshot) requireThat(manifest.id === adapterId, 'MANIFEST_ID_MISMATCH', manifest.id);
    const graph = snapshot?.business ?? await read(join(cwd, 'business.dag.json'));
    report.businessOrder = snapshot?.order ?? businessOrder(graph, adapterId);
    const types = (Array.isArray(manifest.objects) ? manifest.objects : []).map(o => o?.type);
    const produced = [...new Set(graph.nodes.map(n => n.type))];
    report.types = { manifest: types, business: produced };
    // 独立调用时保留旧接口；统一预检已逐字段检查覆盖，允许其他节点继续回放。
    if (!snapshot) {
      for (const type of types) if (!produced.includes(type)) report.issues.push({code:'TYPE_COVERAGE_MISSING', message:type});
      for (const type of produced) if (!types.includes(type)) report.issues.push({code:'TYPE_NOT_DECLARED', message:type});
      if (report.issues.length) return report;
    }
    const nodes = new Map(graph.nodes.map(node => [node.id, node]));
    for (const nodeId of report.businessOrder) {
      const node = nodes.get(nodeId);
      const evidence = [];
      const baselines = await observationBaselines(cwd, node);
      if (!node.evidence?.length) report.unknown.push({ nodeId, code: 'EVIDENCE_MISSING' });
      for (const id of node.evidence ?? []) {
        const detail = { id, mode: 'replay', status: 'passed' };
        evidence.push(detail);
        const issue = (code, message, path, details) => {
          detail.status = 'failed';
          report.issues.push({ nodeId, experimentId: id, code, message, ...(path ? { path } : {}), ...details });
        };
        try {
          const exp = await read(join(cwd, 'experiments', `${id}.json`));
          validateExperiment(exp, node, id, adapterId);
          const baseline = baselines?.[exp.observed?.index];
          const { perturbations, ...sample } = exp;
          const simulated = exp.simulated || node.simulated || node.observation?.simulated;
          const verified = !simulated && baseline && equal(sample, baseline);
          await replay(exp, node, { cwd, probe, types, adapterId, strict }, issue, detail);
          if (!verified && detail.status !== 'failed') {
            detail.status = 'unknown';
            const code = simulated ? 'EXPERIMENT_SIMULATED' : 'OBSERVATION_UNVERIFIED';
            report.unknown.push({ nodeId, experimentId: id, code });
          }
        } catch (e) {
          if (e.code !== 'FILE_MISSING') issue(e.code ?? 'PROBE_FAILED', e.message);
          else {
            detail.status = 'unknown';
            report.unknown.push({ nodeId, experimentId: id, code: 'EXPERIMENT_MISSING' });
          }
        }
      }
      const status = evidence.some(e => e.status === 'failed') ? 'failed'
        : evidence.length && evidence.every(e => e.status === 'passed') ? 'passed' : 'unknown';
      report.nodes.push({ id: nodeId, kind: node.kind, type: node.type, status, evidence });
    }
    if (!report.issues.length) report.status = report.unknown.length || !nodes.size ? 'unknown' : 'passed';
  } catch (e) { report.issues.push({ code: e.code ?? 'VERIFY_FAILED', message: e.message }); }
  return report;
}
