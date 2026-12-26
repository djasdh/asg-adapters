// node bench/audit.mjs <已有批次目录> [--overlay <新版工作区>]
// 离线只读核验交付包：不调用模型或上游，不执行适配器，不改写任何工作区文件。
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { isDeepStrictEqual as equal, parseArgs } from 'node:util';
import { observationBaselines } from '../factory/probe.mjs';
import { checkQuality, matchesRef } from '../factory/quality.mjs';
const usage = '用法：node bench/audit.mjs <已有批次目录> [--overlay <新版工作区>]';
const sha256 = value => createHash('sha256').update(value).digest('hex');
const safeId = value => typeof value === 'string' && /^[\w-][\w.-]*$/.test(value);
const addIssue = (list, code) => { if (!list.includes(code)) list.push(code); };
const isFile = file => { try { return existsSync(file) && statSync(file).isFile(); } catch { return false; } };
const requiredFiles = ['task.json', 'business.dag.json', 'dependency.dag.json', 'deployment.json', 'adapter/asg-extension.json',
  'adapter/index.mjs', 'adapter/gateway.yaml', 'delivery/delivery.json', 'delivery/asg-extension.json', 'delivery/index.mjs',
  'delivery/install.mjs', 'delivery/README.md'];
async function readJson(cwd, file) {
  try { return { data: JSON.parse(await readFile(join(cwd, file), 'utf8')) }; }
  catch (error) { return { error: error.code === 'ENOENT' ? 'missing' : error instanceof SyntaxError ? 'invalid' : 'unreadable' }; }
}
// 摘要按流式计算，避免把大型运行包整块读入内存。
function hashFile(file) {
  return new Promise(done => {
    const hash = createHash('sha256'), stream = createReadStream(file); let settled = false;
    const finish = value => { if (!settled) { settled = true; done(value); } };
    stream.on('error', () => finish(null)); stream.on('data', chunk => hash.update(chunk)); stream.on('end', () => finish(hash.digest('hex')));
  });
}
// 只扫当前交付目录，忽略隐藏文件、历史备份和无产物辅助目录。
function collectWorkspaces(directory) {
  const found = new Map(), markers = ['report.json', 'generation.json', 'delivery/delivery.json', 'delivery/asg-extension.json'];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith('.') || /\.previous-\d+$/.test(entry.name)) continue;
    const cwd = join(directory, entry.name); if (markers.some(file => existsSync(join(cwd, file)))) found.set(entry.name, cwd);
  }
  return found;
}
async function auditOne(cwd, id) {
  const names = ['task.json', 'adapter/asg-extension.json', 'business.dag.json', 'delivery/delivery.json', 'generation.json', 'report.json'];
  const [taskR, manifestR, businessR, deliveryR, generationR, reportR] = await Promise.all(names.map(name => readJson(cwd, name)));
  const task = taskR.data, manifest = manifestR.data, business = businessR.data, delivery = deliveryR.data, generation = generationR.data, report = reportR.data;
  const nodes = Array.isArray(business?.nodes) ? business.nodes : [];
  // 文件完整性与交付快照一致性，只输出相对文件名。
  const files = { missing: [], changed: [], issues: [] };
  for (const file of requiredFiles) if (!isFile(join(cwd, file))) files.missing.push(file);
  const runtimeFile = delivery?.runtime?.file;
  if (typeof runtimeFile === 'string' && /^[^/\\]+$/.test(runtimeFile) && !isFile(join(cwd, 'delivery', runtimeFile))) files.missing.push(`delivery/${runtimeFile}`);
  for (const [source, snapshot] of [['adapter/asg-extension.json', 'delivery/asg-extension.json'], ['adapter/index.mjs', 'delivery/index.mjs']]) {
    if (!isFile(join(cwd, source)) || !isFile(join(cwd, snapshot))) continue;
    try { if (!readFileSync(join(cwd, source)).equals(readFileSync(join(cwd, snapshot)))) files.changed.push(snapshot); }
    catch { addIssue(files.issues, 'FILE_READ_FAILED'); }
  }
  // 生成记录、ID 与提交一致性；留存报告可能被复核更新，因此单独核对回放汇总。
  const generationCheck = { state: null, attempts: 0, recovered: false, replayMatches: false, issues: [] };
  if (!generation) addIssue(generationCheck.issues, generationR.error === 'missing' ? 'GENERATION_MISSING' : 'GENERATION_INVALID');
  else {
    generationCheck.state = typeof generation.state === 'string' ? generation.state : null;
    generationCheck.attempts = Array.isArray(generation.attempts) ? generation.attempts.length : 0;
    generationCheck.recovered = generation.recovered === true;
    if (generation.state !== 'generated') addIssue(generationCheck.issues, 'GENERATION_NOT_GENERATED');
    if (!generationCheck.attempts) addIssue(generationCheck.issues, 'GENERATION_ATTEMPTS_MISSING');
    if (!task?.revision || generation.revision !== task.revision || delivery?.revision !== task.revision) addIssue(generationCheck.issues, 'REVISION_MISMATCH');
    if (task?.repo && delivery?.draft?.repo && delivery.draft.repo !== task.repo) addIssue(generationCheck.issues, 'REPO_MISMATCH');
    generationCheck.replayMatches = typeof generation.replay === 'string' && generation.replay === report?.replay?.status;
    if (!generationCheck.replayMatches) addIssue(generationCheck.issues, 'REPLAY_SUMMARY_MISMATCH');
  }
  if ([task?.adapterId, manifest?.id, delivery?.id, report?.adapterId, generation?.adapterId].some(value => value !== undefined && value !== id)) addIssue(generationCheck.issues, 'ID_MISMATCH');
  // 运行包摘要流式复核，并确认交付记录与报告记录一致。
  const digests = { runtime: 'none', recordMatches: true, issues: [] };
  const deliveryRuntime = delivery?.runtime ?? null, reportRuntime = report?.runtime ?? null;
  digests.recordMatches = equal(deliveryRuntime, reportRuntime); if (!digests.recordMatches) addIssue(digests.issues, 'RUNTIME_RECORD_MISMATCH');
  if (deliveryRuntime) {
    const valid = typeof deliveryRuntime.file === 'string' && /^[^/\\]+$/.test(deliveryRuntime.file) && typeof deliveryRuntime.sha256 === 'string'
      && /^[0-9a-f]{64}$/.test(deliveryRuntime.sha256) && Number.isSafeInteger(deliveryRuntime.size) && deliveryRuntime.size >= 0;
    if (!valid) digests.runtime = 'invalid';
    else if (!isFile(join(cwd, 'delivery', deliveryRuntime.file))) digests.runtime = 'missing';
    else {
      const file = join(cwd, 'delivery', deliveryRuntime.file), actual = await hashFile(file);
      digests.runtime = actual === null ? 'unreadable' : actual === deliveryRuntime.sha256 && statSync(file).size === deliveryRuntime.size ? 'ok' : 'mismatch';
    }
  } else if (reportRuntime) digests.runtime = 'missing';
  // 安装回执保存历史状态；只核对可离线验证的字段，不执行安装或探测。
  const install = { installed: false, loaded: false, available: null, changed: false, missingCredentials: 0, capabilities: 0, inspections: { passed: 0, unknown: 0, other: 0 }, smoke: { executed: 0, error: 0, other: 0 }, issues: [] };
  const ack = report?.gateway?.ack;
  if (!ack || typeof ack !== 'object') addIssue(install.issues, 'ACK_MISSING');
  else {
    install.installed = ack.installed === true; install.loaded = ack.loaded === true; install.changed = ack.changed === true;
    const availability = ack.availability ?? ack.available;
    install.available = typeof availability === 'string' ? availability : null;
    install.missingCredentials = Array.isArray(ack.missing?.credentials) ? ack.missing.credentials.length : 0;
    const bad = [
      [!install.installed, 'ACK_NOT_INSTALLED'], [!install.loaded, 'ACK_NOT_LOADED'], [ack.id !== id, 'ACK_ID_MISMATCH'],
      [delivery?.draft && ack.version !== delivery.draft.version, 'ACK_VERSION_MISMATCH'],
      [ack.repository !== `pack_${sha256(id).slice(0, 16)}`, 'ACK_REPOSITORY_MISMATCH'],
      [typeof ack.packageSha256 !== 'string' || !/^[0-9a-f]{64}$/.test(ack.packageSha256), 'ACK_PACKAGE_SHA_INVALID'],
      [!['full', 'partial', 'none'].includes(install.available), 'ACK_AVAILABLE_INVALID'],
    ];
    for (const [condition, code] of bad) if (condition) addIssue(install.issues, code);
  }
  const capabilities = Array.isArray(report?.gateway?.capabilities) ? report.gateway.capabilities : []; install.capabilities = capabilities.length;
  for (const row of Array.isArray(report?.inspections) ? report.inspections : []) install.inspections[row?.status === 'passed' ? 'passed' : row?.status === 'unknown' ? 'unknown' : 'other']++;
  for (const row of Array.isArray(report?.gateway?.smoke) ? report.gateway.smoke : []) install.smoke[row?.status === 'executed' ? 'executed' : row?.status === 'error' ? 'error' : 'other']++;
  // 复用工厂命名与发现质量检查；失败信息只保留字段级原因。
  const quality = { ok: false, issues: [] };
  try { await checkQuality(cwd, report?.gateway?.capabilities); quality.ok = true; }
  catch (error) { quality.issues.push(String(error?.message ?? 'QUALITY_FAILED').replaceAll(cwd, '').slice(0, 240) || 'QUALITY_FAILED'); }
  // 声明与业务图双向类型覆盖，引用格式复用 matchesRef。
  const coverage = { ok: false, issues: [] };
  const objects = Array.isArray(manifest?.objects) ? manifest.objects : [], engines = Array.isArray(manifest?.search_engines) ? manifest.search_engines : [];
  if (!objects.length) addIssue(coverage.issues, 'MANIFEST_OBJECTS_MISSING'); if (!nodes.length) addIssue(coverage.issues, 'BUSINESS_NODES_MISSING');
  const declared = new Set(objects.map(object => object?.type).filter(type => typeof type === 'string' && type));
  const engineIds = new Set(engines.map(engine => engine?.id).filter(value => typeof value === 'string' && value));
  const nodeTypes = new Set(nodes.filter(node => node?.kind === 'object').map(node => node?.type).filter(Boolean));
  const nodeSources = new Set(nodes.filter(node => node?.kind === 'search').map(node => typeof node.sourceId === 'string' ? node.sourceId : engines[0]?.id).filter(Boolean));
  for (const [set, other, code] of [[declared, nodeTypes, 'DECLARED_TYPE_WITHOUT_NODE'], [nodeTypes, declared, 'NODE_TYPE_NOT_DECLARED'],
    [engineIds, nodeSources, 'DECLARED_SEARCH_WITHOUT_NODE'], [nodeSources, engineIds, 'NODE_SEARCH_NOT_DECLARED']]) {
    for (const value of set) if (!other.has(value)) addIssue(coverage.issues, `${code}:${value}`);
  }
  for (const node of nodes) {
    if (node?.kind !== 'object') continue;
    const nodeId = safeId(node.id) ? node.id : '?';
    if (!matchesRef(node.ref, id, node.type)) addIssue(coverage.issues, `NODE_REF_MISMATCH:${nodeId}`);
    if (node.examples !== undefined && !Array.isArray(node.examples)) addIssue(coverage.issues, `NODE_EXAMPLES_INVALID:${nodeId}`);
    else if (Array.isArray(node.examples) && node.examples.some(ref => !matchesRef(ref, id, node.type))) addIssue(coverage.issues, `NODE_EXAMPLE_MISMATCH:${nodeId}`);
  }
  coverage.ok = coverage.issues.length === 0;
  // 实验只比对本地记录与独立观测基线；模拟、缺文件、无法核对均不当作通过。
  const experiments = { total: 0, simulated: 0, verified: 0, unverified: 0, mismatch: 0, missing: 0, invalid: 0, withoutEvidence: 0 };
  for (const node of nodes) {
    const evidence = Array.isArray(node?.evidence) ? node.evidence : []; if (!evidence.length) experiments.withoutEvidence++;
    const baselines = evidence.length ? await observationBaselines(cwd, node) : undefined;
    for (const evidenceId of evidence) {
      experiments.total++; if (!safeId(evidenceId)) { experiments.invalid++; continue; }
      const result = await readJson(cwd, `experiments/${evidenceId}.json`), exp = result.data;
      if (result.error === 'missing') { experiments.missing++; continue; }
      if (result.error || !exp || typeof exp !== 'object' || Array.isArray(exp) || exp.id !== evidenceId || exp.node !== node.id) { experiments.invalid++; continue; }
      if (exp.simulated === true || node.simulated === true || node.observation?.simulated === true) { experiments.simulated++; continue; }
      const baseline = baselines?.[exp.observed?.index]; if (!baseline) { experiments.unverified++; continue; }
      const { perturbations, ...sample } = exp; if (equal(sample, baseline)) experiments.verified++; else experiments.mismatch++;
    }
  }
  // 输入来源只承认结构化且能在交付来源中核对的记录；自由文本或缺失保持未知。
  const provenance = { recorded: 0, unknown: 0, invalid: 0 };
  const sources = delivery?.sources && typeof delivery.sources === 'object' ? delivery.sources : {};
  const bindingState = (source, tool, requireTool) => !source || typeof source !== 'string' || (requireTool && (typeof tool !== 'string' || !tool)) ? 'bad'
    : !sources[source] ? 'unknown' : typeof tool === 'string' && tool && sources[source].tool !== tool ? 'bad' : 'ok';
  for (const node of nodes) {
    const states = [];
    for (const field of ['observation', 'upstream']) {
      const binding = node?.[field];
      if (binding && typeof binding === 'object' && !Array.isArray(binding) && ('source' in binding || 'tool' in binding)) states.push(bindingState(binding.source, binding.tool, true));
    }
    if (typeof node?.source === 'string' && node.source) states.push(bindingState(node.source, node.tool, node.tool !== undefined));
    if (node?.kind === 'search') { const source = typeof node.sourceId === 'string' ? node.sourceId : engines[0]?.id; if (source) states.push(engineIds.has(source) ? 'ok' : 'bad'); }
    if (!states.length) provenance.unknown++; else if (states.includes('bad')) provenance.invalid++; else if (states.includes('ok')) provenance.recorded++; else provenance.unknown++;
  }
  return { generation: generationCheck, digests, files, install, quality, coverage, experiments, provenance };
}
function summarize(adapters) {
  const summary = { adapters: Object.keys(adapters).length, generation: { ok: 0, issues: 0 }, digests: { ok: 0, none: 0, issues: 0 }, files: { ok: 0, missing: 0, changed: 0, issues: 0 },
    install: { installed: 0, loaded: 0, issues: 0 }, quality: { passed: 0, failed: 0 }, coverage: { passed: 0, failed: 0 }, experiments: { total: 0, simulated: 0, verified: 0, unverified: 0, mismatch: 0, missing: 0, invalid: 0, withoutEvidence: 0 },
    provenance: { recorded: 0, unknown: 0, invalid: 0 } };
  for (const item of Object.values(adapters)) {
    if (!item.generation.issues.length && item.generation.state === 'generated') summary.generation.ok++; if (item.generation.issues.length) summary.generation.issues++;
    if (item.digests.runtime === 'ok') summary.digests.ok++; else if (item.digests.runtime === 'none') summary.digests.none++;
    if (!['ok', 'none'].includes(item.digests.runtime) || !item.digests.recordMatches || item.digests.issues.length) summary.digests.issues++;
    if (!item.files.missing.length && !item.files.changed.length && !item.files.issues.length) summary.files.ok++;
    summary.files.missing += item.files.missing.length; summary.files.changed += item.files.changed.length; summary.files.issues += item.files.issues.length;
    if (item.install.installed) summary.install.installed++; if (item.install.loaded) summary.install.loaded++; summary.install.issues += item.install.issues.length;
    summary.quality[item.quality.ok ? 'passed' : 'failed']++; summary.coverage[item.coverage.ok ? 'passed' : 'failed']++;
    for (const key of Object.keys(summary.experiments)) summary.experiments[key] += item.experiments[key];
    for (const key of Object.keys(summary.provenance)) summary.provenance[key] += item.provenance[key];
  }
  return summary;
}
async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { overlay: { type: 'string' }, help: { type: 'boolean' } } });
  if (values.help) return console.log(usage);
  if (positionals.length !== 1) throw Error(usage);
  const base = resolve(positionals[0]), workspaces = existsSync(base) ? collectWorkspaces(base) : null;
  if (!workspaces) throw Error('批次目录不存在');
  const overlay = { replaced: [], added: [] };
  if (values.overlay) {
    const overlayDir = resolve(values.overlay); if (!existsSync(overlayDir)) throw Error('覆盖目录不存在');
    for (const [id, cwd] of collectWorkspaces(overlayDir)) { (workspaces.has(id) ? overlay.replaced : overlay.added).push(id); workspaces.set(id, cwd); }
  }
  if (!workspaces.size) throw Error('没有可审计的交付包');
  const adapters = {}; for (const id of [...workspaces.keys()].sort()) adapters[id] = await auditOne(workspaces.get(id), id);
  overlay.replaced.sort(); overlay.added.sort();
  const summary = summarize(adapters), e = summary.experiments, p = summary.provenance;
  const report = { scope: '离线只读核验；检查文件记录、声明与观测一致性，不宣称业务正确或线上可读成功', overlay, summary, adapters };
  console.error(`${summary.adapters} 个适配器（替换 ${overlay.replaced.length}、新增 ${overlay.added.length}）；` +
    `生成记录 ${summary.generation.ok}/${summary.adapters}，运行包摘要异常 ${summary.digests.issues}，文件完整 ${summary.files.ok}/${summary.adapters}，` +
    `安装加载 ${summary.install.loaded}/${summary.adapters}，命名与发现质量 ${summary.quality.passed}/${summary.adapters}，` +
    `声明与图及地址一致 ${summary.coverage.passed}/${summary.adapters}；实验 ${e.total} 条：模拟 ${e.simulated}、与观测一致 ${e.verified}、` +
    `无法核对 ${e.unverified}、不一致 ${e.mismatch}、缺失 ${e.missing}、无效 ${e.invalid}；输入来源：已记录 ${p.recorded}、` +
    `未知 ${p.unknown}、异常 ${p.invalid}。仅离线只读，不代表业务正确。`);
  console.log(JSON.stringify(report, null, 2));
}
main().catch(error => {
  console.error(String(error?.message ?? '核验失败').replace(/(?:\/[^\s，。；]+)+/g, '[路径已省略]'));
  process.exitCode = 1;
});
