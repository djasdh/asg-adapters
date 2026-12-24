import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isDeepStrictEqual as equal } from 'node:util';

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
function order(graph, validate) {
  requireThat(Array.isArray(graph?.nodes), 'GRAPH_INVALID', '缺少 nodes');
  const nodes = new Map(), children = new Map(), pending = new Map();
  for (const node of graph.nodes) {
    requireThat(string(node?.id) && Array.isArray(node.dependsOn) && node.dependsOn.every(string)
      && new Set(node.dependsOn).size === node.dependsOn.length, 'NODE_INVALID', `检查节点 ${node?.id} 和 dependsOn`);
    requireThat(!nodes.has(node.id), 'DUPLICATE_NODE_ID', node.id);
    validate(node);
    nodes.set(node.id, node);
    children.set(node.id, []);
    pending.set(node.id, node.dependsOn.length);
  }
  for (const { id, dependsOn } of nodes.values()) {
    for (const dep of dependsOn) {
      requireThat(nodes.has(dep), 'MISSING_DEPENDENCY', `${id} 依赖 ${dep}`);
      children.get(dep).push(id);
    }
  }
  const sorted = graph.nodes.filter(n => !pending.get(n.id)).map(n => n.id);
  for (const id of sorted) {
    for (const child of children.get(id)) {
      pending.set(child, pending.get(child) - 1);
      if (!pending.get(child)) sorted.push(child);
    }
  }
  requireThat(sorted.length === nodes.size, 'CYCLE', `无法排序：${[...nodes.keys()].filter(k => pending.get(k)).join(', ')}`);
  return sorted;
}

function businessOrder(graph, adapterId) {
  return order(graph, n => {
    requireThat(['search', 'object'].includes(n.kind), 'INVALID_BUSINESS_KIND', n.id);
    requireThat(string(n.type), 'NODE_INVALID', `${n.id} 缺少 type`);
    if (n.kind === 'object') checkRef(n.ref, adapterId);
    else requireThat(string(n.query), 'NODE_INVALID', `${n.id} 缺少 query`);
    const ids = n.evidence ?? [];
    requireThat(Array.isArray(ids) && ids.every(x => string(x) && /^[\w-][\w.-]*$/.test(x))
      && new Set(ids).size === ids.length, 'INVALID_EVIDENCE_ID', n.id);
  });
}

export function validateGraphs({ dependency, business, deployment, adapterId }) {
  requireThat(string(adapterId) && /^[a-z0-9][a-z0-9._-]{1,62}[a-z0-9]$/.test(adapterId)
    && !['web', 'file'].includes(adapterId), 'INVALID_ADAPTER_ID', adapterId);
  const remote = deployment?.fullyRemote;
  requireThat(remote !== null, 'DEPLOYMENT_UNDECIDED', '是否完全远端尚未确定');
  requireThat(typeof remote === 'boolean', 'DEPLOYMENT_INVALID', 'fullyRemote 必须是布尔值');
  const dependencyOrder = order(dependency, n => {
    requireThat(['remote', 'local', 'build', 'asset', 'external'].includes(n.kind), 'INVALID_DEPENDENCY_KIND', n.id);
    requireThat(!remote || n.kind === 'remote', 'NOT_FULLY_REMOTE', `${n.id} 需要本地部署`);
  });
  return { fullyRemote: remote, dependencyOrder, businessOrder: businessOrder(business, adapterId) };
}

async function read(path) {
  try { return JSON.parse(await readFile(path, 'utf8')); }
  catch (e) {
    if (e.code === 'ENOENT') e.code = 'FILE_MISSING';
    if (e instanceof SyntaxError) e.code = 'INVALID_JSON';
    throw e;
  }
}

function keys(path) {
  requireThat(string(path) && /^[^.\[\]]+(?:\[\d+\]|\.[^.\[\]]+)*$/.test(path), 'EXPERIMENT_INVALID', `无效路径 ${path}`);
  return path.replace(/\[(\d+)\]/g, '.$1').split('.');
}
const at = (value, parts) => parts.reduce((obj, key) => obj != null && Object.hasOwn(obj, key) ? obj[key] : undefined, value);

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
  for (const variant of exp.perturbations ?? []) {
    requireThat(record(variant.expect) && record(variant.set) && Object.keys(variant.set).length === 1,
      'EXPERIMENT_INVALID', '每个对照只能改变一个变量，且需要 expect');
  }
}

function checkValue(value, node, types, issue) {
  if (node.kind === 'search') {
    requireThat(value?.ok === true && Array.isArray(value.results), 'OUTPUT_INVALID', '搜索失败或缺少 results');
    for (const item of value.results) {
      checkRef(item?.ref);
      requireThat(string(item.text), 'OUTPUT_INVALID', '候选缺少 text');
    }
    return;
  }
  if (!types.includes(value?.type)) issue('ASG_TYPE_UNDECLARED', value?.type);
  if (value?.type !== node.type) issue('ASG_TYPE_MISMATCH', `期望 ${node.type}，实际 ${value?.type}`);
  requireThat(value?.data !== undefined && (value.version === undefined || string(value.version)), 'OUTPUT_INVALID', '缺少 data 或版本无效');
  if (value.links !== undefined) requireThat(record(value.links), 'OUTPUT_INVALID', 'links 必须为对象');
  const links = Object.values(value.links ?? {});
  if (value.type === 'collection') {
    requireThat(Array.isArray(value.data?.items), 'OUTPUT_INVALID', '集合缺少 data.items');
    links.push(...value.data.items);
  }
  for (const l of links) {
    checkRef(l?.ref);
    requireThat((l.version === undefined || string(l.version)) && (l.text === undefined || typeof l.text === 'string'),
      'OUTPUT_INVALID', '关联对象格式无效');
  }
}

async function replay(exp, node, context, add) {
  const { cwd, probe, types } = context;
  let problems = 0;
  const issue = (code, message) => { problems++; add(code, message); };
  async function run(input, expect) {
    const request = { op: exp.op, mocks: structuredClone(input.mocks) };
    if (node.kind === 'object') request.ref = input.ref;
    else request.query = input.query;
    const { calls, value, error } = await probe(request, cwd);
    const failure = error ?? (node.kind === 'search' && value?.ok === false
      ? { code: value.error?.code ?? value.error?.kind, message: value.error?.message } : undefined);
    const actual = calls.map(({ source, args }) => ({ source, args }));
    if (!equal(actual, expect.calls)) issue('CALL_MISMATCH', `期望 ${JSON.stringify(expect.calls)}，实际 ${JSON.stringify(actual)}`);
    if (expect.error) {
      const { code, message, messageIncludes } = expect.error;
      if (!failure || failure.code !== code || message !== undefined && failure.message !== message
        || messageIncludes && !failure.message?.includes(messageIncludes)) issue('ERROR_MISMATCH', `期望 ${code}，实际 ${failure?.code}`);
      return { error: failure };
    }
    requireThat(!error, 'UNEXPECTED_ERROR', error?.message);
    checkValue(value, node, types, issue);
    for (const marker of expect.markers ?? []) {
      const found = at(value, keys(marker.path));
      requireThat(['exists', 'equals', 'contains'].some(k => k in marker), 'EXPERIMENT_INVALID', `缺少字段断言：${marker.path}`);
      if ('exists' in marker && marker.exists !== (found !== undefined)
        || 'equals' in marker && !equal(found, marker.equals)
        || 'contains' in marker && !(typeof found === 'string' && found.includes(marker.contains))) {
        issue('MARKER_MISMATCH', `${marker.path} 与预期不符`);
      }
    }
    return value;
  }
  const baseline = await run(exp, exp.expect);
  if (problems) return 0;
  let perturbations = 0;
  // 对直映字段额外生成一次新值，检出只对已给样本返回常量的实现。
  for (const {from, to, perturb = true} of exp.observed?.markers ?? []) {
    if (!perturb) continue;
    const input = structuredClone(exp);
    const path = from.split('.');
    const field = path.pop();
    const result = input.mocks[0].result;
    const decode = path.indexOf('$json');
    let parent = result, encode;
    if (decode >= 0) {
      const text = at(result, path.slice(0, decode - 1));
      const key = path[decode - 1];
      const data = JSON.parse(text[key]);
      parent = at(data, path.slice(decode + 1));
      encode = () => { text[key] = JSON.stringify(data); };
    } else parent = at(result, path);
    const original = parent?.[field];
    if (!string(original) && !Number.isSafeInteger(original)) continue;
    const replacement = string(original) ? `${original}-asg-37` : original + 37;
    parent[field] = replacement;
    encode?.();
    await run(input, { calls: exp.expect.calls, markers: [{path:to, equals:replacement}] });
    perturbations++;
  }
  for (const { set, expect } of exp.perturbations ?? []) {
    const input = structuredClone(exp);
    const [[path, replacement]] = Object.entries(set);
    const parts = keys(path);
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
    const value = await run(input, { calls: exp.expect.calls, ...expect });
    perturbations++;
    if (equal(baseline, value) === (expect.changed ?? true)) issue('PERTURBATION_UNDETECTED', `${path} 的输出变化与预期不符`);
  }
  return perturbations;
}

// 回放通过仅代表复现了给定样本；实际网关调用另记在 gateway.smoke。
export async function verifyBusiness(cwd, adapterId, probe) {
  const report = { adapterId, status: 'failed', issues: [], unknown: [], nodes: [] };
  try {
    const manifest = await read(join(cwd, 'adapter/asg-extension.json'));
    requireThat(manifest.id === adapterId, 'MANIFEST_ID_MISMATCH', manifest.id);
    const graph = await read(join(cwd, 'business.dag.json'));
    report.businessOrder = businessOrder(graph, adapterId);
    const types = (manifest.objects ?? []).map(o => o.type);
    const produced = [...new Set(graph.nodes.map(n => n.type))];
    report.types = { manifest: types, business: produced };
    for (const type of types) if (!produced.includes(type)) report.issues.push({code:'TYPE_COVERAGE_MISSING', message:type});
    for (const type of produced) if (!types.includes(type)) report.issues.push({code:'TYPE_NOT_DECLARED', message:type});
    if (report.issues.length) return report;
    const nodes = new Map(graph.nodes.map(node => [node.id, node]));
    for (const nodeId of report.businessOrder) {
      const node = nodes.get(nodeId);
      const evidence = [];
      if (!node.evidence?.length) report.unknown.push({ nodeId, code: 'EVIDENCE_MISSING' });
      for (const id of node.evidence ?? []) {
        const detail = { id, mode: 'replay', status: 'passed' };
        evidence.push(detail);
        const issue = (code, message) => {
          detail.status = 'failed';
          report.issues.push({ nodeId, experimentId: id, code, message });
        };
        try {
          const exp = await read(join(cwd, 'experiments', `${id}.json`));
          validateExperiment(exp, node, id, adapterId);
          detail.perturbations = await replay(exp, node, { cwd, probe, types, adapterId }, issue);
          if (exp.simulated && detail.status !== 'failed') {
            detail.status = 'unknown';
            report.unknown.push({ nodeId, experimentId: id, code: 'EXPERIMENT_SIMULATED' });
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
