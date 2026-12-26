import { isDeepStrictEqual } from 'node:util';
import { fork } from 'node:child_process';
import { matchesRef } from './quality.mjs';

// 每个地址独立启动，不让父对象、前一项或模块缓存成为读取的隐含前提。
function coldRead(cwd, ref, timeout_ms) {
  return new Promise((resolve, reject) => {
    const child = fork(import.meta.filename, [], {
      cwd, execArgv: [], stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
      timeout: (Number(timeout_ms) > 0 ? Number(timeout_ms) : 30000) + 5000,
    });
    child.once('error', reject);
    child.once('message', resolve);
    child.once('exit', code => resolve({ error: `独立读取进程退出：${code}` }));
    child.send({ ref, timeout_ms });
  });
}

if (import.meta.main && process.send) {
  process.once('message', async ({ ref, timeout_ms }) => {
    try {
      const { kit } = await import('./kit.mjs');
      process.send(await kit({ op: 'resolve', ref, timeout_ms }), () => process.exit());
    }
    catch (error) { process.send({ error: error.message }, () => process.exit()); }
  });
}

function field(value, path) {
  return path.split('.').reduce((v, k) => v != null && Object.hasOwn(v, k) ? v[k] : undefined, value);
}

export function checkRoundtrip({ path = 'items', identity, limit = 2 }, issue) {
  if (typeof path !== 'string' || !path.trim()) issue('path', '需要集合路径');
  if (!Number.isSafeInteger(limit) || limit < 1) issue('limit', '需要正整数 limit');
  if (!Array.isArray(identity) || !identity.length || !identity.every(k => typeof k === 'string' && k.trim() && k !== 'ref')) {
    issue('identity', 'identity 需要非空的稳定身份字段路径数组');
  }
}

// 身份字段由业务实验指定，不能从相同标题、返回成功或链接可打开推断对象相同。
export async function roundtrip({ ref, path = 'items', identity, limit = 2, timeout_ms }, cwd, task, manifest) {
  const types = manifest.objects.map(o => o.type);
  const typeOf = address => types.find(t => matchesRef(address, task.adapterId, t));
  if (!typeOf(ref)) throw Error('需要已声明的集合地址');
  checkRoundtrip({ path, identity, limit }, (_, message) => { throw Error(message); });
  const parent = await coldRead(cwd, ref, timeout_ms);
  if (parent.error) return { status: 'unknown', reason: parent.error, checks: [] };
  if (parent.value?.type !== typeOf(ref)) return { status: 'failed', reason: '集合类型不符', checks: [] };
  const items = field(parent.value.data, path);
  if (!Array.isArray(items) || !items.length) return { status: 'unknown', reason: '未取得非空集合', checks: [] };
  const checks = [];
  for (const [index, item] of items.slice(0, limit).entries()) {
    const address = item?.ref;
    const check = { index, ref: address, status: 'failed' };
    checks.push(check);
    if (!typeOf(address)) { check.reason = '成员缺少已声明的对象引用'; continue; }
    const missing = identity.filter(k => {
      const v = field(item, k);
      return !(typeof v === 'string' && v.trim() || Number.isFinite(v));
    });
    if (missing.length) { Object.assign(check, { status: 'unknown', missing }); continue; }
    const { value, error } = await coldRead(cwd, address, timeout_ms);
    if (error) { Object.assign(check, { status: 'unknown', reason: error }); continue; }
    check.type = value?.type;
    check.mismatches = identity.filter(k => !isDeepStrictEqual(field(item, k), field(value?.data, k)));
    if (check.type !== typeOf(address)) check.reason = '成员类型不符';
    else if (!check.mismatches.length) check.status = 'passed';
  }
  const status = ['failed','unknown'].find(s => checks.some(c => c.status === s)) ?? 'passed';
  return { status, total: items.length, checks };
}
