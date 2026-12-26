// 对照历史验收结果与当前两个预检入口。通过编程接口调用，不生成、构建、安装或改写原工作区。
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { kit } from '../factory/kit.mjs';
import { check, selection } from '../factory/pipeline.mjs';

const work = resolve(process.argv[2] ?? '.runs/005-apps');
if (!process.env.ASG_GATEWAY_ROOT) throw Error('需要 ASG_GATEWAY_ROOT 指向已编译的正式网关');
const read = async path => JSON.parse(await readFile(path, 'utf8'));
const tasks = await selection('003');
const history = await read(join(work, 'results.json'));
const previous = await read(join(import.meta.dirname, '../batches/003/preflight.json'));
const priorIssues = new Map(previous.items.map(row => [row.adapterId,row.issues]));
const reviewed = await read(join(import.meta.dirname, '../batches/003/perturbation-deltas.json'));
const records = new Map(history.map(r => [r.adapterId, r]));
assert.equal(history.length, tasks.length);
assert.equal(records.size, tasks.length);
assert.equal(priorIssues.size, tasks.length);
for (const id of Object.keys(reviewed)) assert.ok(records.has(id),id);

// 匹配真实拒绝原因，避免拿无关报错误算成检出。
function expected(reason) {
  if (reason.includes('inputSources.')) return reason.includes('dependsOn') ? 'INPUT_DEPENDENCY_MISSING' : 'INPUT_SOURCE_INVALID';
  if (reason.includes('engine.id 必须等于')) return 'ENGINE_ID_MISMATCH';
  if (reason.includes('本地来源须使用')) return 'LOCAL_TRANSPORT_INVALID';
  if (reason.includes('业务图搜索源')) return 'SEARCH_SOURCE_MISMATCH';
  if (reason.includes('私有来源') || reason.includes('来源配置错误')) return 'SOURCE_SCHEMA_INVALID';
  throw Error('历史反例类型变化，请核对基线');
}

const items = [];
for (const {adapterId, revision} of tasks) {
  const cwd = join(work, adapterId);
  const row = records.get(adapterId);
  const task = await read(join(cwd, 'task.json'));
  assert.equal(task.adapterId, adapterId);
  assert.equal(task.revision, revision, adapterId);
  assert.equal(row?.revision, revision, adapterId);
  const lint = await kit({op:'lint'}, cwd);
  const formal = await check(cwd, {strict:true, preflightOnly:true});
  assert.deepEqual(lint, formal, adapterId);
  const codes = [...new Set(lint.issues.map(i => i.code))].sort();
  const failed = row.state === 'failed';
  const expectedCode = failed ? expected(row.reason) : undefined;
  const issues = lint.issues.map(({code,file,path}) => ({code,file,path}));
  const originalIssues = priorIssues.get(adapterId);
  assert.ok(originalIssues,adapterId);
  // 旧诊断逐项保留。新增诊断按阶段、错误码、文件及实际字段路径核对，不能豁免整份工作区。
  const key = ({code,file,path})=>JSON.stringify([code,file,path]);
  const remaining = new Set(originalIssues.map(key));
  const additions = lint.issues.filter(x=>!remaining.delete(key(x)));
  const actual = additions.map(({code,file,path,phase,declaredSource,detectedSource})=>
    JSON.stringify([code,file,path,phase,declaredSource,detectedSource])).sort();
  const delta = reviewed[adapterId];
  const sha256 = createHash('sha256').update(actual.join('\n')).digest('hex');
  const matchesDelta = delta ? delta.count===actual.length && delta.sha256===sha256 : actual.length===0;
  const matches = remaining.size===0 && matchesDelta &&
    (failed ? codes.includes(expectedCode) : row.state==='generated' && lint.status===(delta?'failed':'passed'));
  items.push({ adapterId, original:row.state, preflight:lint.status, matches, expectedCode,
    ...(delta || additions.length ? {newDiagnostics:additions.length,sha256,review:delta?.reason} : {}),issues });
}
const count = predicate => items.filter(predicate).length;
const summary = { total:items.length, aligned:items.length, detected:count(r=>r.original==='failed' && r.matches),
  accepted:count(r=>r.original==='generated' && r.preflight==='passed'),
  newlyRejected:items.filter(r=>r.original==='generated' && r.preflight!=='passed').map(r=>r.adapterId),
  diagnostics:items.reduce((n,r)=>n+r.issues.length,0),
  unexpected:items.filter(r=>!r.matches).map(r=>r.adapterId) };
console.log(JSON.stringify({summary,items}, null, 2));
console.error(JSON.stringify(summary));
if (summary.unexpected.length || summary.detected !== 17 || summary.accepted + summary.newlyRejected.length !== 83) process.exitCode=1;
