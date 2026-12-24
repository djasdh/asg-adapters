import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { promisify, parseArgs } from 'node:util';
import { cp, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createInterface } from 'node:readline';
import { basename, join, resolve } from 'node:path';
import { parse } from 'yaml';
import { install } from './install.mjs';

const exec = promisify(execFile);
const root = resolve(import.meta.dirname, '..');
const model = 'opencode-go/deepseek-v4.1-flash';
const target = `${process.platform}-${process.arch}`;
const text = path => readFile(path, 'utf8');
const read = async path => JSON.parse(await text(path));
const write = (path, value) => writeFile(path, JSON.stringify(value, null, 2) + '\n');

export async function selection() {
  const rows = (await text(join(root, 'batches/002/selection.jsonl'))).trim().split('\n').map(s => JSON.parse(s));
  for (const field of ['adapterId', 'repo']) {
    if (new Set(rows.map(x => x[field].toLowerCase())).size !== rows.length) throw Error(`重复的 ${field}`);
  }
  return rows;
}

async function fromUrl(source) {
  const match = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+?)[\/]?(?:#([a-f0-9]{40}))?$/i.exec(source);
  if (!match) throw Error(`需要 GitHub 仓库 URL，可用 # 指定提交：${source}`);
  const name = match[2].replace(/\.git$/i, '');
  const repo = `${match[1]}/${name}`;
  const revision = match[3] ?? (await exec('git', ['ls-remote', `https://github.com/${repo}.git`, 'HEAD'])).stdout.split(/\s/)[0];
  if (!revision) throw Error(`找不到 HEAD：${repo}`);
  const adapterId = repo.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 64).replace(/-$/, '');
  return { adapterId, repo, revision, name };
}

export async function prepare(task, cwd) {
  await mkdir(cwd, { recursive: true });
  const upstream = join(cwd, 'upstream');
  if (!existsSync(join(upstream, '.git'))) await exec('git', ['init', '-q', upstream]);
  const git = (...args) => exec('git', args, { cwd: upstream });
  const url = `https://github.com/${task.repo}.git`;
  const head = await git('rev-parse', 'HEAD').then(r => r.stdout.trim(), () => null);
  if (head !== task.revision) {
    await git('fetch', '-q', '--depth=1', url, task.revision);
    await git('checkout', '-q', '--detach', task.revision);
  }
  for (const dir of ['adapter', 'experiments']) await mkdir(join(cwd, dir), { recursive: true });
  const tools = Object.fromEntries(['pack', 'probe', 'dag', 'pipeline'].map(name => [name, join(root, `factory/${name}.mjs`)]));
  await write(join(cwd, 'task.json'), { ...task, target, tools, model });
}

async function generate(cwd, attempt) {
  const task = await read(join(cwd, 'task.json'));
  const feedback = attempt ? '\n上次检查失败。读取 failure.json，沿用现有工作区，修复后重新验证。' : '';
  const prompt = `${await text(join(root, 'prompts/adapt.md'))}\n任务：${JSON.stringify(task)}${feedback}`;
  const child = spawn('opencode', ['run', '--standalone', '--auto', '--model', model, '--format', 'json'], {
    cwd, stdio: ['pipe', 'pipe', 'inherit'],
  });
  const done = new Promise((yes, no) => {
    child.on('error', no);
    child.on('close', (code, signal) => code === 0 ? yes() : no(Error(`OpenCode 退出：${signal ?? code}`)));
  });
  child.stdin.on('error', e => { if (e.code !== 'EPIPE') child.kill(); });
  child.stdin.end(prompt);
  const usage = [];
  let error;
  const events = createInterface({ input: child.stdout });
  const consume = async () => {
    for await (const line of events) {
      if (!line.startsWith('{')) continue;
      const event = JSON.parse(line);
      if (event.type === 'step_finish') usage.push(event.part.tokens);
      if (event.type === 'error') error = line.slice(0, 1200);
    }
  };
  await Promise.all([consume(), done]);
  if (error) throw Error(error);
  if (!usage.length) throw Error('OpenCode 未返回完成事件');
  return usage;
}

// 快照只收录声明了绑定的文件。正式安装校验后由 ASG 的 discover 覆盖初始能力目录。
async function prepareDelivery(cwd, output, task, business, fullyRemote) {
  const dir = join(cwd, 'adapter');
  const manifest = await read(join(dir, 'asg-extension.json'));
  const id = task.adapterId;
  if (manifest.id !== id || manifest.entry !== 'index.mjs' || manifest.api_version !== 2 || !manifest.services?.includes('mcp')) {
    throw Error('ASG manifest 的 id、entry、api_version 或 services 不符合任务');
  }
  const config = parse(await text(join(dir, 'gateway.yaml')));
  const sources = config.search.sources;
  const entries = Object.entries(sources);
  const declared = config.extensions[id].mcp_sources;
  if (!entries.length || declared.length !== entries.length || entries.some(([key]) => !declared.includes(key))) {
    throw Error('mcp_sources 与来源不一致');
  }
  let local = false;
  for (const [key, { transport: t, type, adapter_only, tool }] of entries) {
    if (type !== 'mcp' || adapter_only !== true || !tool) throw Error(`来源配置错误：${key}`);
    if (t.type === 'http') {
      const url = new URL(t.url);
      if (!['http:', 'https:'].includes(url.protocol) || /^(localhost|127\.|0\.0\.0\.0|\[::1\])/.test(url.hostname)) {
        throw Error(`本地 HTTP 服务须由运行包启动并桥接到 stdio：${key}`);
      }
    } else if (t.type === 'stdio' && t.runtime === 'upstream' && !t.command) local = true;
    else throw Error(`本地来源须使用 stdio + runtime: upstream：${key}`);
  }
  if (fullyRemote === local) throw Error('fullyRemote 与实际绑定不符');
  let runtime;
  if (local) {
    const { pack } = await import('./pack.mjs');
    const result = await pack({ op: 'bundle', target }, cwd);
    const file = basename(result.file);
    await cp(result.file, join(output, file));
    runtime = { file, sha256: result.sha256, size: result.size, target };
  }
  const objects = manifest.objects ?? [];
  const search = manifest.search_engines ?? [];
  const objectNodes = new Set(business.nodes.filter(n => n.kind === 'object').map(n => n.type));
  for (const object of objects) {
    if (!objectNodes.has(object.type)) throw Error(`对象 ${object.type} 缺少可冷读的业务节点`);
  }
  const searches = business.nodes.filter(node => node.kind === 'search');
  if (Boolean(searches.length) !== manifest.provides.includes('search') || search.length !== Number(searches.length > 0)) {
    throw Error('搜索节点、provides 和 search_engines 不一致');
  }
  if (searches.some(n => n.sourceId && n.sourceId !== search[0].id)) throw Error('业务图搜索源与 manifest 不一致');
  const capabilities = [
    ...objects.map(o => ({ tool: 'object', sourceId: id, capability: { type: o.type, searchable: !!o.searchable } })),
    ...search.map(o => ({ tool: 'search', sourceId: o.id, capability: { category: 'general', requiresQuery: true } })),
  ];
  const draft = { adapterId: id, platforms: [], repo: task.repo, domain: task.domain, status: 'untested',
    name: manifest.name, version: manifest.version, gatewayMin: '0.7.0', objects: objects.map(o => o.type), capabilities };
  const smoke = business.nodes.map(({ id, kind, type, ref, query, sourceId }) => ({
    id, kind, type, ref, query, sourceId: sourceId ?? search[0]?.id,
  }));
  await write(join(output, 'delivery.json'), { id, revision: task.revision, runtime, sources, draft, smoke });
  for (const name of ['asg-extension.json', 'index.mjs', 'README.md']) await cp(join(dir, name), join(output, name));
  await cp(join(import.meta.dirname, 'install.mjs'), join(output, 'install.mjs'));
  return { runtime, sources };
}

export async function check(cwd, { gateway = process.env.ASG_GATEWAY_ROOT, smoke = false, rebuild = false } = {}) {
  const { validateGraphs, verifyBusiness } = await import('./dag.mjs');
  const { probe } = await import('./probe.mjs');
  const [task, dependency, business, deployment] = await Promise.all(
    ['task', 'dependency.dag', 'business.dag', 'deployment'].map(n => read(join(cwd, `${n}.json`))));
  const { adapterId } = task;
  const plan = validateGraphs({ dependency, business, deployment, adapterId });
  if (!plan.businessOrder.length || !plan.dependencyOrder.length) throw Error('两张 DAG 都必须有节点');
  if (!plan.fullyRemote && !dependency.nodes.some(n => n.kind === 'local')) throw Error('依赖图缺少本地入口');
  if (!plan.fullyRemote && (rebuild || !existsSync(join(cwd, 'runtime/runtime.json')))) {
    await buildRuntime(cwd, dependency, plan.dependencyOrder);
  }
  const scratch = await mkdtemp(join(tmpdir(), 'asg-verify-'));
  const stage = await mkdtemp(join(cwd, 'stage-'));
  try {
    const { runtime, sources } = await prepareDelivery(cwd, stage, task, business, plan.fullyRemote);
    for (const node of business.nodes) {
      if (node.observation && sources[node.observation.source]?.tool !== node.observation.tool) {
        throw Error(`节点 ${node.id} 绑定的工具与黑盒观测不符`);
      }
    }
    const replay = await verifyBusiness(cwd, adapterId, async (request, base) => {
      const trace = await probe(request, base ?? cwd);
      for (const call of trace.calls ?? []) {
        if (!Object.hasOwn(sources, call.source)) throw Error(`未授权来源：${call.source}`);
      }
      return trace;
    });
    await write(join(cwd, 'replay.json'), replay);
    if (replay.status === 'failed') throw Error(`实验反例：${JSON.stringify(replay).slice(0, 3000)}`);
    if (!gateway) throw Error('需要 ASG_GATEWAY_ROOT 指向已编译的 ASG 网关');
    const installed = await install(stage, scratch, resolve(gateway), { testRoot: true, smoke });
    const missing = installed.ack.missing?.credentials ?? [];
    const inspections = [];
    const inspected = new Map();
    for (const [source, { transport, tool }] of Object.entries(installed.sources)) {
      if (transport.type !== 'stdio') continue;
      if (Object.values(transport.env).some(v => v.startsWith('env:') && missing.includes(v.slice(4)))) {
        inspections.push({ source, status: 'unknown', reason: '缺少凭据' });
        continue;
      }
      const key = JSON.stringify(transport);
      if (!inspected.has(key)) {
        const observed = await probe({ op: 'inspect', transport }, scratch);
        const tools = observed.tools ?? observed.value?.tools ?? observed.value;
        if (!Array.isArray(tools)) throw Error(`无法读取运行包工具目录：${JSON.stringify(observed.error)}`);
        inspected.set(key, tools.map(t => t.name));
      }
      if (!inspected.get(key).includes(tool)) throw Error(`运行包没有 ${source} 绑定的 ${tool}`);
      inspections.push({ source, status: 'passed' });
    }
    const { sources: _, ...gatewayResult } = installed;
    const report = { adapterId, plan, replay, runtime, inspections, gateway: gatewayResult };
    await write(join(cwd, 'report.json'), report);
    const failures = installed.smoke.filter(t => t.status === 'error');
    if (failures.length) throw Error(`正式调用失败，见 report.json：${JSON.stringify(failures).slice(0, 1200)}`);
    const delivery = await read(join(stage, 'delivery.json'));
    delivery.draft.capabilities = installed.capabilities;
    await write(join(stage, 'delivery.json'), delivery);
    const dest = join(cwd, 'delivery');
    await rm(dest, { recursive: true, force: true });
    await rename(stage, dest);
    return report;
  } finally {
    await rm(scratch, { recursive: true, force: true });
    await rm(stage, { recursive: true, force: true });
  }
}

async function buildRuntime(cwd, dependency, order) {
  const { pack } = await import('./pack.mjs');
  const nodes = new Map(dependency.nodes.map(n => [n.id, n]));
  await rm(join(cwd, 'runtime'), { recursive: true, force: true });
  for (const id of order) {
    for (const step of nodes.get(id).steps ?? []) {
      try { await pack(step, cwd); }
      catch (e) { throw Error(`构建节点 ${id}（${step.op}）：${e.message}`); }
    }
  }
}

async function runTask(task, options) {
  const cwd = join(options.work, task.adapterId);
  const usage = [];
  const start = Date.now();
  const result = { adapterId: task.adapterId, revision: task.revision, model, usage,
    promptSha256: createHash('sha256').update(await text(join(root, 'prompts/adapt.md'))).digest('hex'), attempts: [] };
  try {
    if (!options.prepare && existsSync(cwd)) {
      // 调整提示词后从空目录开始，避免复用上次生成的代码和结论。
      await rename(cwd, `${cwd}.previous-${start}`);
    }
    await prepare(task, cwd);
    if (options.prepare) return { ...result, state: 'prepared' };
    for (let attempt = 0; ; attempt++) {
      usage.push(await generate(cwd, attempt));
      try {
        const report = await check(cwd, { ...options, rebuild: true });
        result.attempts.push({ state: 'generated' });
        await rm(join(cwd, 'failure.json'), { force: true });
        Object.assign(result, { state: 'generated', replay: report.replay.status, fullyRemote: report.plan.fullyRemote });
        break;
      } catch (e) {
        result.attempts.push({ state: 'failed', reason: e.message.slice(0, 3000) });
        await write(join(cwd, 'failure.json'), { message: e.message });
        if (attempt >= options.retries) throw e;
      }
    }
  } catch (e) { Object.assign(result, { state: 'failed', reason: e.message.slice(0, 3000) }); }
  result.elapsedMs = Date.now() - start;
  await mkdir(cwd, {recursive:true});
  await write(join(cwd, 'generation.json'), result);
  return result;
}

async function main() {
  const { positionals: [mode, ...ids], values } = parseArgs({ allowPositionals: true, options: {
    jobs: { type: 'string', default: '4' }, retries: { type: 'string', default: '1' },
    work: { type: 'string', default: '.runs' }, smoke: { type: 'boolean' }, all: { type: 'boolean' }, rebuild: { type: 'boolean' },
  } });
  if (mode === 'check') return console.log(JSON.stringify(await check(resolve(ids[0] ?? '.'), values), null, 2));
  const tasks = mode === 'list' || values.all || ids.some(id => !id.startsWith('https:')) ? await selection() : [];
  if (mode === 'list') return console.log(JSON.stringify(tasks.map(t => t.adapterId)));
  if (!['run', 'prepare'].includes(mode) || !values.all && !ids.length) {
    throw Error('用法：npm run factory -- list | prepare <id> | run <id...> [--all --jobs 4 --retries 1 --smoke] | check <工作区>');
  }
  const jobs = Number(values.jobs), retries = Number(values.retries);
  if (!Number.isInteger(jobs) || jobs < 1 || !Number.isInteger(retries) || retries < 0) throw Error('并行数或重试次数不合法');
  const queue = values.all ? tasks : await Promise.all([...new Set(ids)].map(async id => {
    if (id.startsWith('https:')) return fromUrl(id);
    const task = tasks.find(t => t.adapterId === id);
    if (!task) throw Error(`第二批没有 ${id}`);
    return task;
  }));
  if (new Set(queue.map(t => t.adapterId)).size !== queue.length) throw Error('多个任务指向同一工作区');
  if (mode === 'run' && !existsSync(join(process.env.ASG_GATEWAY_ROOT ?? '', 'dist/cli/asg.js'))) {
    throw Error('请先设置 ASG_GATEWAY_ROOT，指向已编译的网关');
  }
  const work = resolve(values.work);
  const results = [];
  const total = queue.length;
  await Promise.all(Array.from({ length: Math.min(jobs, queue.length) }, async () => {
    while (queue.length) {
      const task = queue.shift();
      const r = await runTask(task, { work, prepare: mode === 'prepare', retries, smoke: values.smoke });
      results.push(r);
      console.log(r.adapterId, r.state, r.reason ?? '');
    }
  }));
  await write(join(work, 'results.json'), results.sort((a, b) => a.adapterId.localeCompare(b.adapterId)));
  if (mode === 'run') {
    const first = results.filter(r => r.attempts[0]?.state === 'generated').length;
    const retried = results.filter(r => r.attempts.length > 1);
    const generated = results.filter(r => r.state === 'generated').length;
    const rate = (n, d) => d ? `${n}/${d} (${(100*n/d).toFixed(2)}%)` : '未执行';
    const summary = { first: rate(first,total), retry: rate(generated-first,retried.length),
      cumulative: rate(generated,total), replay: rate(results.filter(r => r.replay === 'passed').length,total) };
    await write(join(work,'summary.json'), summary);
    console.log(summary);
  }
  if (results.some(r => r.state === 'failed')) process.exitCode = 1;
}

if (import.meta.main) await main();
