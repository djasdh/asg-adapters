import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { promisify, parseArgs } from 'node:util';
import { cp, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { install } from './install.mjs';
import { execute, lockBatch, save } from './runner.mjs';
import { assertReady } from './diagnostics.mjs';
export async function buildRuntime(...args) {
  return (await import('./runtime.mjs')).buildRuntime(...args);
}

const exec = promisify(execFile);
const root = resolve(import.meta.dirname, '..');
const variant = process.env.ASG_FACTORY_VARIANT;
if (variant && !['low', 'high', 'max'].includes(variant)) throw Error('ASG_FACTORY_VARIANT 支持 low、high、max');
const baseModel = process.env.ASG_FACTORY_MODEL || 'opencode-go/deepseek-v4.1-flash';
if (!/^[\w.-]+\/[\w.-]+$/.test(baseModel)) throw Error('ASG_FACTORY_MODEL 需要 provider/model，档位请用 ASG_FACTORY_VARIANT');
export const model = baseModel + (variant ? `#${variant}` : '');
const cli = resolve(process.env.ASG_FACTORY_CLI || join(root, '.runs/.cli/opencode'));
const target = `${process.platform}-${process.arch}`;
const text = path => readFile(path, 'utf8');
const read = async path => JSON.parse(await text(path));
const write = (path, value) => writeFile(path, JSON.stringify(value, null, 2) + '\n');

export async function selection(batch = '002') {
  if (!/^\d{3}$/.test(batch)) throw Error('批次需要三位数字，如 003');
  const rows = (await text(join(root, 'batches', batch, 'selection.jsonl'))).trim().split('\n').map(s => JSON.parse(s));
  for (const field of ['adapterId', 'repo']) {
    if (new Set(rows.map(x => x[field].toLowerCase())).size !== rows.length) throw Error(`重复的 ${field}`);
  }
  return rows;
}

function fromUrl(source) {
  const match = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+?)[\/]?(?:#([a-f0-9]{40}))?$/i.exec(source);
  if (!match) throw Error(`需要 GitHub 仓库 URL，可用 # 指定提交：${source}`);
  const name = match[2].replace(/\.git$/i, '');
  const repo = `${match[1]}/${name}`;
  const adapterId = newAdapterId(repo);
  return { adapterId, repo, revision: match[3]?.toLowerCase(), name };
}

async function resolveHead(repo, signal) {
  const { ASG_FACTORY_MODEL_KEY, OPENCODE_API_KEY, ...env } = process.env;
  let revision;
  const status = await execute('git', ['ls-remote', `https://github.com/${repo}.git`, 'HEAD'], {
    env, signal, onLine(line) { revision = /^([a-f0-9]{40})\s+HEAD$/.exec(line)?.[1]; },
  });
  if (status !== 0 || !revision) throw Error(`找不到 HEAD：${repo}`);
  return revision;
}

// 已有名单的 ID 是稳定引用前缀。新 URL 去除通用协议词，保留所有者以区分同名项目。
export function newAdapterId(repo) {
  const slug = s => s.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const [owner, name] = repo.split('/');
  const parts = slug(name);
  const business = parts.filter(p => p !== 'mcp' && !(parts.includes('mcp') && p === 'server'));
  const id = [...slug(owner), ...business].join('-');
  if (id.length >= 3 && id.length <= 64 && !['web','file'].includes(id) && business.length) return id;
  const suffix = createHash('sha256').update(repo.toLowerCase()).digest('hex').slice(0, 10);
  return `${id.slice(0, 53).replace(/-$/, '') || 'source'}-${suffix}`;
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
  const tools = Object.fromEntries(['pack', 'probe', 'dag', 'pipeline', 'kit'].map(name => [name, join(root, `factory/${name}.mjs`)]));
  await write(join(cwd, 'task.json'), { ...task, target, tools, model });
}

// --standalone 只隔离服务进程；HOME 和 XDG 路径决定配置、会话库和插件的归属。
export function workerEnv(home, parent = process.env) {
  const env = Object.fromEntries(Object.entries(parent).filter(([key]) =>
    !key.startsWith('OPENCODE_') && !key.startsWith('XDG_') && !key.startsWith('ASG_FACTORY_')));
  const temp = existsSync(join(home, 'tmp')) ? join(home, 'tmp') : home;
  return { ...env, HOME: home, USERPROFILE: home, XDG_RUNTIME_DIR: home, TMPDIR: temp, TMP: temp, TEMP: temp,
    XDG_CONFIG_HOME: join(home, 'config'), XDG_DATA_HOME: join(home, 'data'),
    XDG_STATE_HOME: join(home, 'state'), XDG_CACHE_HOME: join(home, 'cache'),
    GOFLAGS: `${parent.GOFLAGS ?? ''} -modcacherw`.trim(), CI: 'true',
    OPENCODE_DB: join(home, 'data/opencode/opencode.db'), OPENCODE_DISABLE_PROJECT_CONFIG: '1',
    OPENCODE_API_KEY: parent.ASG_FACTORY_MODEL_KEY };
}

function requireModel() {
  if (!process.env.ASG_FACTORY_MODEL_KEY?.trim()) throw Error('请设置工厂专用 ASG_FACTORY_MODEL_KEY，不读取个人登录');
  if (!existsSync(cli)) throw Error('没有工厂专用的 OpenCode，请运行 npm run setup:cli');
}

async function generate(cwd, { promptText, feedback, home, gateway, signal, usage, tools, checkpoint }) {
  requireModel();
  const task = await read(join(cwd, 'task.json'));
  const repair = feedback ? '\n读取 failure.json 的全部 issues 和 blocked，一次修复全部独立反例并重新 lint。复用现有 runtime，只有构建输入变化才重新 build。保留 observe 的 observation、examples 和 evidence，引用一律为 id@type=值?key=value。尽量在 8 步内完成，独立命令合并执行，勿重读工厂。' : '';
  const input = `${promptText}\n任务：${JSON.stringify(task)}${repair}`;
  const env = workerEnv(home);
  if (gateway) env.ASG_GATEWAY_ROOT = resolve(gateway);
  env.ASG_BUILD_CACHE = resolve(home, '..', 'kit-build.json');
  let error, capacity;
  function onLine(line) {
    if (!line.startsWith('{')) return;
    let event;
    try { event = JSON.parse(line); } catch { error ??= 'OpenCode 返回无效 JSON'; return; }
    const { type, part } = event;
    if (type === 'error') { error = `OpenCode：${event.error?.message ?? '生成出错'}`; capacity = capacityError(event.error); }
    if (type === 'step_finish' && part?.tokens) usage.push(part.tokens);
    else if (type === 'tool_use' && part?.tool) {
      const counts = tools[part.tool] ??= { calls: 0, errors: 0 };
      counts.calls++;
      if (part.state?.status === 'error') counts.errors++;
    } else return;
    checkpoint();
  }
  try {
    const status = await execute(cli, ['run', '--standalone', '--archived', '--auto', '--model', model, '--format', 'json'],
      { cwd, env, signal, input, onLine });
    if (error) throw Object.assign(Error(error), { modelUnavailable: capacity });
    if (status !== 0) throw Error(`OpenCode 退出：${status}`);
    if (!usage.length) throw Error('OpenCode 未返回完成事件');
  } catch (e) {
    // CLI 来不及输出最后一步时，只从本次独立库补齐已落盘的用量。
    if (existsSync(env.OPENCODE_DB)) {
      try {
        const { DatabaseSync } = await import('node:sqlite');
        const db = new DatabaseSync(env.OPENCODE_DB, { readOnly: true });
        try {
          const rows = db.prepare("SELECT data FROM session_message WHERE type='assistant' ORDER BY seq").all();
          const tokens = rows.map(row => JSON.parse(row.data).tokens).filter(Boolean);
          usage.push(...tokens.slice(usage.length));
        } finally { db.close(); }
      } catch { /* 不完整的数据库不能覆盖流式统计或原始错误。 */ }
    }
    throw e;
  }
}

// 快照只收录声明了绑定的文件。正式安装校验后由 ASG 的 discover 覆盖初始能力目录。
async function prepareDelivery({ cwd, task, business, manifest, sources, plan, entry, readme }, output) {
  const id = task.adapterId;
  let runtime;
  if (!plan.fullyRemote) {
    const { pack } = await import('./pack.mjs');
    const result = await pack({ op: 'bundle', target }, cwd);
    const file = basename(result.file);
    await cp(result.file, join(output, file));
    runtime = { file, sha256: result.sha256, size: result.size, target };
  }
  const objects = manifest.objects ?? [];
  const search = manifest.search_engines ?? [];
  const capabilities = [
    ...objects.map(o => ({ tool: 'object', sourceId: id, capability: { type: o.type, searchable: !!o.searchable } })),
    ...search.map(o => ({ tool: 'search', sourceId: o.id, capability: { category: 'general', requiresQuery: true } })),
  ];
  const draft = { adapterId: id, platforms: [], repo: task.repo, domain: task.domain, status: 'untested',
    name: manifest.name, description: manifest.description, version: manifest.version, gatewayMin: '0.7.0', objects: objects.map(o => o.type), capabilities };
  const smoke = business.nodes.map(({ id, kind, type, ref, query, sourceId }) => ({
    id, kind, type, ref, query, sourceId: sourceId ?? search[0]?.id,
  }));
  await write(join(output, 'delivery.json'), { id, revision: task.revision, runtime, sources, draft, smoke });
  // 快照就是通过预检的输入；构建步骤即使改写工作区，也不能悄悄换掉交付文件。
  await write(join(output, 'asg-extension.json'), manifest);
  await writeFile(join(output, 'index.mjs'), entry);
  await writeFile(join(output, 'README.md'), readme);
  await cp(join(import.meta.dirname, 'install.mjs'), join(output, 'install.mjs'));
  return runtime;
}

export async function check(cwd, { gateway = process.env.ASG_GATEWAY_ROOT, smoke = false, rebuild = false, strict = false, cacheFile, preflightOnly = false } = {}) {
  const { preflight, installedChecks } = await import('./contract.mjs');
  const ctx = await preflight(cwd, { gateway, strict });
  if (preflightOnly) return ctx.report;
  const { task, plan, replay } = ctx;
  if (replay) await write(join(cwd, 'replay.json'), replay);
  assertReady(ctx.report);
  const { adapterId } = task;
  const { ensureRuntime } = await import('./runtime.mjs');
  const reusedBuild = await ensureRuntime(ctx, { rebuild, cacheFile });
  const scratch = await mkdtemp(join(tmpdir(), 'asg-verify-'));
  const stage = await mkdtemp(join(cwd, 'stage-'));
  try {
    const runtime = await prepareDelivery(ctx, stage);
    const installed = await install(stage, scratch, resolve(gateway), { testRoot: true, smoke });
    const checks = await installedChecks(ctx, installed, scratch);
    const { sources: _, ...gatewayResult } = installed;
    const report = { adapterId, plan, preflight:ctx.report, replay, runtime, ...checks, gateway: gatewayResult, strict, reusedBuild };
    await write(join(cwd, 'report.json'), report);
    assertReady(checks.diagnostics);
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

async function stage(cwd, home, signal, request) {
  const env = workerEnv(home);
  delete env.OPENCODE_API_KEY;
  env.ASG_FACTORY_MODEL = baseModel;
  if (variant) env.ASG_FACTORY_VARIANT = variant;
  let response;
  const status = await execute(process.execPath, [join(import.meta.dirname, 'stage.mjs')], {
    cwd, env, signal, input: JSON.stringify(request),
    onLine(line) { if (line.startsWith('ASG_STAGE ')) response = JSON.parse(line.slice(10)); },
  });
  if (status !== 0 || (!request.task && !response?.replay)) {
    throw Object.assign(Error(response?.reason ?? `流水线子进程退出：${status}`), {
      retryable: response?.retryable, diagnostics:response?.diagnostics,
    });
  }
  return response;
}

async function optionalJson(path) {
  try { return await read(path); }
  catch (e) { if (e.code !== 'ENOENT' && !(e instanceof SyntaxError)) throw e; }
}

// 只有同一任务、模型和提示词的记录可以续用；中断在验收阶段时先重验，避免再次付费。
async function resumePoint(cwd, identity, smoke, retries) {
  const previous = await optionalJson(join(cwd, 'generation.json'));
  if (!previous || !Array.isArray(previous.attempts) || !Array.isArray(previous.usage)) return;
  const delivery = await optionalJson(join(cwd, 'delivery/delivery.json'));
  const sameSource = previous.adapterId === identity.adapterId && previous.revision === identity.revision &&
    previous.promptSha256 === identity.promptSha256;
  // 已通过严格验收的交付不因更换生产模型而重做；未完成尝试仍要求同一模型和提示词。
  if (sameSource && previous.state === 'generated' && previous.strict && (!smoke || previous.smoke) &&
      delivery?.id === identity.adapterId && delivery.revision === identity.revision &&
      ['index.mjs', 'asg-extension.json', 'README.md', 'install.mjs', delivery.runtime?.file].filter(Boolean)
        .every(name => existsSync(join(cwd, 'delivery', name)))) return { completed: previous };
  if (!Object.keys(identity).every(k => previous[k] === identity[k])) return;
  const canCheck = previous.phase === 'generate' &&
    ['business.dag.json', 'dependency.dag.json', 'deployment.json', 'adapter/index.mjs'].every(file => existsSync(join(cwd, file)));
  const recheck = previous.state === 'generated' || (previous.phase === 'check' && !previous.retryable) || canCheck;
  // 续跑只花剩余的修复次数。验收中断可以免费复核，准备失败尚未使用模型。
  // 旧记录曾把额度不足记成失败；保留现场和用量，重新进入同一轮，不消耗预算。
  if (previous.phase === 'generate' &&
      capacityError(previous.attempts.at(-1)?.reason) && (previous.state === 'failed' || previous.state === 'paused')) {
    return { previous: { ...previous, state: 'paused' }, recheck: false };
  }
  if (!recheck && previous.phase !== 'prepare' && previous.state === 'failed' && previous.attempts.length > retries) {
    return { completed: previous };
  }
  const task = await optionalJson(join(cwd, 'task.json'));
  if (task?.adapterId !== identity.adapterId || task.revision !== identity.revision) return;
  // 早期准备进程丢失档位；生成记录中的完整模型标识已在上方匹配。
  if (task.model !== model && task.model !== model.split('#')[0]) return;
  if (recheck) return { previous, recheck: true };
  if (previous.state === 'failed' && previous.phase !== 'prepare') return { previous, recheck: false };
}

// 外部模型额度是整个工厂的阻断条件，不属于适配器验收失败，也不能消耗修复预算。
export function capacityError(error) {
  if (!error) return false;
  return error.type === 'provider.rate-limit' ||
    /usage_limit_reached|usage limit has been reached|all credentials for model .* are cooling down/i.test(error.message ?? String(error));
}

function reason(error) {
  const key = process.env.ASG_FACTORY_MODEL_KEY;
  const message = key ? error.message.replaceAll(key, '[已隐藏]') : error.message;
  return error.diagnostics ? message : message.slice(0, 3000);
}

export async function runTask(task, options) {
  if (!task.adapterId || !/^[a-z0-9][a-z0-9_-]*$/i.test(task.adapterId)) throw Error('无效的工作区名称');
  const timeout = options.timeout ?? 2700;
  const deadline = new AbortController();
  const timer = setTimeout(() => deadline.abort(Error(`任务超时（${timeout} 秒）`)), timeout * 1000);
  const signal = options.signal ? AbortSignal.any([options.signal, deadline.signal]) : deadline.signal;
  try {
    if (!task.revision) task = { ...task, revision: await resolveHead(task.repo, signal) };
    return await runWorkspace(task, options, signal);
  } finally { clearTimeout(timer); }
}

async function runWorkspace(task, options, signal) {
  const { work, prepare: prepareOnly, retries = 1, smoke = false } = options;
  const cwd = resolve(work, task.adapterId);
  const start = Date.now();
  const promptText = await text(join(root, 'prompts/adapt.md'));
  const identity = { adapterId: task.adapterId, revision: task.revision, model,
    promptSha256: createHash('sha256').update(promptText).digest('hex') };
  const resume = options.resume && !prepareOnly && await resumePoint(cwd, identity, smoke, retries);
  if (resume?.completed) return resume.completed;
  signal.throwIfAborted();
  const prior = resume?.previous;
  if (prior && !resume.recheck) requireModel();
  if (!prepareOnly && !prior) {
    requireModel();
    if (existsSync(cwd)) await rename(cwd, `${cwd}.previous-${start}`);
  }
  await mkdir(cwd, { recursive: true });
  const result = { ...identity, state: 'running', phase: prior ? prior.phase : 'prepare', smoke,
    usage: prior?.usage ?? [], attempts: prior?.attempts ?? [] };
  const checkpoint = () => {
    result.elapsedMs = (prior?.elapsedMs ?? 0) + Date.now() - start;
    if (!prepareOnly) save(join(cwd, 'generation.json'), result);
  };
  let directory, attempt;
  try {
    checkpoint();
    const base = resolve(work, '.workers');
    await mkdir(base, { recursive: true, mode: 0o700 });
    directory = await mkdtemp(join(base, 'w-'));
    const gateway = options.gateway ?? process.env.ASG_GATEWAY_ROOT;
    for (let round = 0; ; round++) {
      signal.throwIfAborted();
      const home = join(directory, String(round));
      await mkdir(join(home, 'tmp'), { recursive: true, mode: 0o700 });
      await mkdir(join(home, 'data/opencode'), { recursive: true });
      if (!prior && !round) await stage(cwd, home, signal, { task });
      if (prepareOnly) return { ...result, state: 'prepared' };
      if (resume?.recheck && !round) {
        result.recovered = true;
        attempt = result.attempts.at(-1) ?? {};
        if (!result.attempts.length) result.attempts.push(attempt);
        if (attempt.reason) attempt.previousReason = attempt.reason;
        Object.assign(attempt, { state: 'running', method: 'recheck', reason: undefined });
      } else {
        requireModel();
        if (prior && !round && prior.state !== 'paused' && !existsSync(join(cwd, 'failure.json'))) {
          save(join(cwd, 'failure.json'), { message: prior.reason || '上次执行中断，请利用现有文件继续。' });
        }
        result.phase = 'generate';
        if (prior?.state === 'paused' && !round && result.attempts.length) {
          attempt = result.attempts.at(-1);
          Object.assign(attempt, { state: 'running', reason: undefined });
          if (result.usage.length < result.attempts.length) result.usage.push([]);
        } else {
          attempt = { state: 'running', tools: Object.create(null) };
          result.attempts.push(attempt);
          result.usage.push([]);
        }
        const usage = result.usage.at(-1);
        checkpoint();
        await generate(cwd, { promptText, feedback: existsSync(join(cwd, 'failure.json')), home, gateway, signal, usage, tools: attempt.tools, checkpoint });
      }
      result.phase = 'check';
      checkpoint();
      let report;
      try {
        report = await stage(cwd, home, signal, { smoke, gateway: gateway && resolve(gateway), cacheFile:join(directory,'build.json') });
      } catch (e) {
        if (!e.retryable || signal.aborted) throw e;
        const message = reason(e);
        Object.assign(attempt, { state: 'failed', reason: message });
        const key = process.env.ASG_FACTORY_MODEL_KEY;
        const full = JSON.stringify({ message: e.message, ...e.diagnostics }, (_, v) =>
          key && typeof v === 'string' ? v.replaceAll(key, '[已隐藏]') : v);
        save(join(cwd, 'failure.json'), JSON.parse(full));
        if (result.attempts.length > retries || !process.env.ASG_FACTORY_MODEL_KEY?.trim() || !existsSync(cli)) throw e;
        continue;
      }
      attempt.state = 'generated';
      Object.assign(result, { ...report, state: 'generated', strict: true });
      checkpoint();
      await rm(join(cwd, 'failure.json'), { force: true }).catch(e => console.warn(`清理反馈失败：${e.code}`));
      break;
    }
  } catch (e) {
    const failure = { state: e.modelUnavailable || reason(e).match(/usage_limit_reached|usage limit has been reached|all credentials for model .* are cooling down/i) ? 'paused' : 'failed', reason: reason(e) };
    if (attempt) Object.assign(attempt, failure);
    else result.attempts.push(failure);
    Object.assign(result, failure, { retryable: !!e.retryable });
    checkpoint();
  } finally {
    // 只读缓存清理失败不应触发新的生成。
    if (directory) await rm(directory, { recursive: true, force: true, maxRetries: 3 }).catch(e => {
      console.warn(`临时目录清理失败 ${directory}: ${e.code}`);
    });
  }
  return result;
}

async function main() {
  const { positionals: [mode, ...ids], values } = parseArgs({ allowPositionals: true, options: {
    batch: { type: 'string', default: '002' },
    jobs: { type: 'string', default: '4' }, retries: { type: 'string', default: '1' },
    timeout: { type: 'string', default: '2700' }, strict: { type: 'boolean' }, preflight: { type:'boolean' },
    work: { type: 'string', default: '.runs' }, smoke: { type: 'boolean' }, all: { type: 'boolean' }, rebuild: { type: 'boolean' }, resume: { type:'boolean' },
  } });
  if (mode === 'check') {
    if (values.preflight && (values.smoke || values.rebuild)) throw Error('--preflight 不能与 --smoke 或 --rebuild 同时使用');
    const options = values.preflight ? { strict:true, preflightOnly:true } : values;
    const report = await check(resolve(ids[0] ?? '.'), options);
    if (values.preflight && report.status !== 'passed') process.exitCode = 1;
    return console.log(JSON.stringify(report, null, 2));
  }
  const tasks = mode === 'list' || values.all || ids.some(id => !id.startsWith('https:')) ? await selection(values.batch) : [];
  if (mode === 'list') return console.log(JSON.stringify(tasks.map(t => t.adapterId)));
  if (!['run', 'prepare'].includes(mode) || !values.all && !ids.length) {
    throw Error('用法：npm run factory -- list | prepare <id> | run <id...> [--all --work .runs --jobs 4 --retries 1 --timeout 2700 --resume --smoke] | check <工作区> [--preflight | --strict --rebuild --smoke]');
  }
  const jobs = Number(values.jobs), retries = Number(values.retries);
  const timeout = Number(values.timeout);
  if (!Number.isInteger(timeout) || timeout < 1 || timeout * 1000 > 2147483647) throw Error('--timeout 需要合法的正整数秒数');
  if (!Number.isInteger(jobs) || jobs < 1 || !Number.isInteger(retries) || retries < 0) throw Error('并行数或重试次数不合法');
  const queue = values.all ? tasks : [...new Set(ids)].map(id => {
    if (id.startsWith('https:')) return fromUrl(id);
    const task = tasks.find(t => t.adapterId === id);
    if (!task) throw Error(`批次 ${values.batch} 没有 ${id}`);
    return task;
  });
  if (new Set(queue.map(t => t.adapterId)).size !== queue.length) throw Error('多个任务指向同一工作区');
  if (mode === 'run' && !existsSync(join(process.env.ASG_GATEWAY_ROOT ?? '', 'dist/cli/asg.js'))) {
    throw Error('请先设置 ASG_GATEWAY_ROOT，指向已编译的网关');
  }
  const work = resolve(values.work);
  await mkdir(work, { recursive: true });
  const unlock = lockBatch(work);
  const stop = new AbortController();
  const interrupt = signal => {
    process.exitCode = signal === 'SIGINT' ? 130 : 143;
    stop.abort(Error(`批次中断：${signal}`));
  };
  process.on('SIGINT', interrupt);
  process.on('SIGTERM', interrupt);
  try {
    await batch(queue, mode, { work, jobs, retries, timeout, prepare: mode === 'prepare',
      smoke: values.smoke, resume: values.resume, signal: stop.signal });
  } finally {
    process.off('SIGINT', interrupt);
    process.off('SIGTERM', interrupt);
    unlock();
  }
}

async function batch(queue, mode, options) {
  const { work, jobs, signal } = options;
  const results = [];
  const total = queue.length;
  let paused = false;
  if (mode === 'run' && !options.resume) requireModel();
  await Promise.all(Array.from({ length: Math.min(jobs, queue.length) }, async () => {
    while (queue.length && !signal.aborted && !paused) {
      const task = queue.shift();
      console.log(`${new Date().toISOString()} ${task.adapterId} ${mode} ${model}`);
      const r = await runTask(task, options).catch(e => ({ adapterId: task.adapterId, revision: task.revision,
        state: 'failed', attempts: [], usage: [], reason: reason(e) }));
      results.push(r);
      if (r.state === 'paused') paused = true;
      console.log(r.adapterId, r.state, r.reason ?? '');
    }
  }));
  save(join(work, 'results.json'), results.sort((a, b) => a.adapterId.localeCompare(b.adapterId)));
  if (mode === 'run') {
    const summary = summarize(results, total);
    if (queue.length) summary.pending = queue.map(task => task.adapterId);
    save(join(work,'summary.json'), summary);
    console.log(summary);
  }
  if (!signal.aborted && results.some(r => r.state === 'failed')) process.exitCode = 1;
}

// 复核恢复单列，不能把它算成首次生成成功，也不能把未消耗模型的复核算作修复。
export function summarize(results, total = results.length) {
  const success = r => r.state === 'generated';
  const restored = r => success(r) && r.attempts.at(-1)?.method === 'recheck';
  const first = results.filter(r => success(r) && r.attempts.length === 1 && !restored(r)).length;
  const retried = results.filter(r => r.attempts.length > 1);
  const rate = (n, d) => d ? `${n}/${d} (${(100*n/d).toFixed(2)}%)` : '未执行';
  const tokens = { steps:0, input:0, output:0, reasoning:0, cacheRead:0, cacheWrite:0 };
  for (const row of results) for (const round of row.usage) for (const t of round) {
    tokens.steps++;
    for (const k of ['input','output','reasoning']) tokens[k] += t[k] ?? 0;
    tokens.cacheRead += t.cache?.read ?? 0;
    tokens.cacheWrite += t.cache?.write ?? 0;
  }
  return { first:rate(first,total), retry:rate(retried.filter(r=>success(r) && !restored(r)).length,retried.length),
    recovered:results.filter(restored).map(r=>r.adapterId), paused:results.filter(r => r.state === 'paused').map(r => r.adapterId),
    cumulative:rate(results.filter(success).length,total),
    replay:rate(results.filter(r=>success(r) && r.replay==='passed').length,total), tokens };
}

if (import.meta.main) await main();
