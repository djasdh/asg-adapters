import { spawn, spawnSync } from 'node:child_process';
import { closeSync, openSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

// 小型检查点同步替换，信号处理及并发任务都不会读到半份 JSON。
export function save(file, data) {
  const temp = `${file}.${process.pid}.part`;
  writeFileSync(temp, JSON.stringify(data, null, 2) + '\n', { mode: 0o600 });
  renameSync(temp, file);
}

// 与原续跑脚本使用同一把锁。flock 对共享的打开文件描述加锁，进程退出即释放。
export function lockBatch(work) {
  const fd = openSync(join(work, 'resume.lock'), 'a');
  const lock = spawnSync('flock', ['-n', '3'], { env: { PATH: process.env.PATH }, stdio: ['ignore', 'ignore', 'inherit', fd] });
  if (lock.status === 0) return () => closeSync(fd);
  closeSync(fd);
  throw lock.error ?? Error(lock.status === 1 ? `批次正在运行：${work}` : `无法锁定批次：${work}`);
}

function kill(pid, signal) {
  try { process.kill(pid, signal); }
  catch (e) { if (e.code !== 'ESRCH') throw e; }
}

// 安装返回的清单、引用和来源错误是可供模型修复的反例，不能因为命令调用的是 asg.js 就判为基础设施故障。
export function infrastructureFailure(error, preparing = false) {
  if (!preparing && error?.diagnostics) {
    const { issues, blocked } = error.diagnostics;
    if (issues.some(i => i.code === 'GATEWAY_UNAVAILABLE') || blocked.some(item => item.missing.includes('ASG_GATEWAY_ROOT'))) return true;
    if (!issues.some(i => i.code === 'BUILD_FAILED' || i.code === 'RUNTIME_START_FAILED')) return false;
  }
  const message = error?.message ?? String(error);
  return Boolean(preparing || error?.signal || error?.syscall?.startsWith('spawn') ||
    /\b(ENOSPC|EDQUOT|EIO|EROFS|EMFILE|ENFILE|ENOMEM|ETIMEDOUT|ECONNRESET|EAI_AGAIN|ENETUNREACH|ECONNREFUSED)\b/.test(message) ||
    /exit (ENOENT|SIGKILL)|ASG_GATEWAY_ROOT|请提供已编译的 ASG|网关未返回安装结果/.test(message));
}

// 工具可能自行建立进程组。终止前收集 Linux 各线程的子进程，包括这些独立进程组。
function descendants(pid, pids = new Set()) {
  const tasks = `/proc/${pid}/task`;
  let threads;
  try { threads = readdirSync(tasks); } catch { return pids; }
  for (const tid of threads) {
    let children;
    try { children = readFileSync(join(tasks, tid, 'children'), 'utf8'); } catch { continue; }
    for (const child of children.trim().split(/\s+/).map(Number)) {
      if (child && !pids.has(child)) descendants(child, pids.add(child));
    }
  }
  return pids;
}

// 定时器留在调度进程，验收中的同步安装和打包也受同一任务时限约束。
export async function execute(command, args, { cwd, env, signal, input, onLine }) {
  signal.throwIfAborted();
  const child = spawn(command, args, { cwd, env, detached: true, stdio: ['pipe', 'pipe', env.OPENCODE_API_KEY ? 'ignore' : 'inherit'] });
  let failure, escalation, children;
  const force = () => {
    kill(-child.pid, 'SIGKILL');
    for (const pid of children) kill(pid, 'SIGKILL');
  };
  const stop = () => {
    if (!child.pid || escalation) return;
    children = descendants(child.pid);
    kill(-child.pid, 'SIGTERM');
    for (const pid of children) kill(pid, 'SIGTERM');
    escalation = setTimeout(() => {
      force();
      child.stdout.destroy();
      child.stdin.destroy();
    }, 750);
  };
  const fail = error => { failure ??= error; stop(); };
  signal.addEventListener('abort', stop, { once: true });
  child.on('error', fail);
  child.stdin.on('error', e => { if (e.code !== 'EPIPE') fail(e); });
  child.stdin.end(input);
  const lines = createInterface({ input: child.stdout });
  lines.on('error', fail);
  lines.on('line', line => {
    try { onLine(line); } catch (e) { fail(e); }
  });
  // 主进程正常退出时也要收掉继承了管道或留在后台的子进程。
  child.on('exit', () => { if (!escalation) kill(-child.pid, 'SIGKILL'); });
  const status = await new Promise(resolve => child.on('close', (code, sig) => resolve(sig ?? code)));
  signal.removeEventListener('abort', stop);
  if (escalation) {
    clearTimeout(escalation);
    force();
  }
  signal.throwIfAborted();
  if (failure) throw failure;
  return status;
}
