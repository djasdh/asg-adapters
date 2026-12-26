import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { normalizeInput, validateResult } from '../factory/enrich.mjs';

const enrichCli = join(import.meta.dirname, '../factory/enrich.mjs');
const TOKENS = { input: 10, output: 5, reasoning: 2, cache: { read: 3, write: 1 } };
const tokens = calls => ({ input: calls * 10, output: calls * 5, reasoning: calls * 2, cache: { read: calls * 3, write: calls * 1 } });

function mockSource(stateDir, behaviors) {
  return `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const stateDir = ${JSON.stringify(stateDir)};
const behaviors = ${JSON.stringify(behaviors)};
const prompt = fs.readFileSync(0, 'utf8');
const argv = process.argv.slice(2);
const fail = (code, message) => { console.error(message); process.exit(code); };
const cfgPath = path.join(process.env.XDG_CONFIG_HOME || '', 'opencode', 'opencode.json');
if (!process.env.XDG_CONFIG_HOME || !fs.existsSync(cfgPath)) fail(10, '缺少独立配置');
const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
const entries = Object.entries(cfg.agents || {});
if (entries.length !== 1) fail(11, 'agent 数量不符');
const [agentName, agent] = entries[0];
if (agent.mode !== 'primary' || agent.steps !== 3 || !Array.isArray(agent.permissions) || agent.permissions.length !== 1) fail(12, 'agent 配置不符');
const perm = agent.permissions[0];
if (perm.action !== '*' || perm.resource !== '*' || perm.effect !== 'deny') fail(13, '未禁用工具');
if (typeof agent.system !== 'string' || !agent.system.includes('JSON')) fail(14, 'system 不符');
const modelAt = argv.indexOf('--model');
if (argv[modelAt + 1] !== 'opencode-go/deepseek-v4.1-flash#high') fail(15, '模型不符');
for (const flag of ['run', '--standalone', '--archived', '--agent', '--format']) if (!argv.includes(flag)) fail(16, '参数缺少 ' + flag);
if (argv[argv.indexOf('--agent') + 1] !== agentName) fail(17, 'agent 名不符');
if (argv[argv.indexOf('--format') + 1] !== 'json') fail(18, '格式不符');
if (argv.includes('--auto')) fail(19, '不应启用 --auto');
if (process.env.OPENCODE_API_KEY !== 'mock-key') fail(20, '缺少模型密钥');
for (const key of ['ASG_FACTORY_MODEL_KEY', 'OPENCODE_SESSION_ID', 'OPENCODE_CONFIG', 'ASG_GATEWAY_ROOT']) {
  if (process.env[key] !== undefined) fail(21, '泄漏环境 ' + key);
}
if (!process.cwd().startsWith(process.env.HOME + path.sep)) fail(22, 'cwd 不在临时 HOME');
if (fs.readdirSync(process.cwd()).length) fail(23, 'cwd 非空');
if (prompt.includes('mock-key')) fail(24, '提示含密钥');
if (prompt.includes('factory/enrich')) fail(25, '提示含项目路径');
const marker = '资料：' + String.fromCharCode(10);
const at = prompt.lastIndexOf(marker);
if (at < 0) fail(26, '提示缺少资料');
let raw;
try { raw = JSON.parse(prompt.slice(at + marker.length)); } catch { fail(27, '资料不是 JSON'); }
const id = raw.adapterId;
const types = Array.isArray(raw.objects) ? raw.objects.map(x => typeof x === 'string' ? x : x.type) : Object.keys(raw.objects || {});
const hasSearch = raw.search !== undefined ||
  (Array.isArray(raw.search_engines) && raw.search_engines.length > 0) ||
  (Array.isArray(raw.provides) && raw.provides.includes('search'));
const countFile = path.join(stateDir, id + '.count');
let count = fs.existsSync(countFile) ? Number(fs.readFileSync(countFile, 'utf8')) : 0;
count++;
fs.writeFileSync(countFile, String(count));
fs.appendFileSync(path.join(stateDir, 'calls.jsonl'), JSON.stringify({
  id, count, argv, home: process.env.HOME, cwd: process.cwd(),
}) + String.fromCharCode(10));
const answer = valid => {
  const objects = {};
  const list = types.slice(0, valid ? types.length : Math.max(0, types.length - 1));
  for (const type of list) {
    objects[type] = { description: type + '业务说明', aliases: [type + '核心名', '中文问法' + type, 'english-' + type] };
  }
  return {
    adapterId: id, name: '业务-' + id, description: '业务说明-' + id, objects,
    ...(hasSearch ? { search: { description: '搜索业务说明', aliases: ['搜索核心名', '中文搜索', 'search-alias'] } } : {}),
  };
};
const emit = (value, usage) => {
  process.stdout.write(JSON.stringify({ type: 'text', part: { text: typeof value === 'string' ? value : JSON.stringify(value) } }) + String.fromCharCode(10));
  process.stdout.write(JSON.stringify({ type: 'step_finish', part: { tokens: usage || ${JSON.stringify(TOKENS)} } }) + String.fromCharCode(10));
};
const behavior = behaviors[id] || 'ok';
if (behavior === 'ok') {
  emit(answer(true));
} else if (behavior === 'invalid-once') {
  emit(answer(count !== 1));
} else if (behavior === 'fail-once') {
  if (count === 1) {
    process.stdout.write(JSON.stringify({ type: 'error', error: { type: 'mock-key' } }) + String.fromCharCode(10));
    process.exitCode = 2;
  } else {
    emit(answer(true));
  }
} else if (behavior === 'always-fail') {
  process.stdout.write(JSON.stringify({ type: 'error', error: { type: 'mock-key' } }) + String.fromCharCode(10));
  process.exitCode = 2;
} else if (behavior === 'timeout-once') {
  if (count === 1) setTimeout(() => {}, 10000);
  else emit(answer(true));
}
`;
}

function harness(t) {
  const dir = mkdtempSync(join(tmpdir(), 'enrich-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const stateDir = join(dir, 'state');
  mkdirSync(stateDir);
  const cli = join(dir, 'mock-opencode');
  const behaviors = { alpha: 'ok', beta: 'invalid-once', gamma: 'fail-once', slow: 'timeout-once', bad: 'always-fail' };
  writeFileSync(cli, mockSource(stateDir, behaviors), { mode: 0o755 });
  const env = { PATH: process.env.PATH, ASG_FACTORY_MODEL_KEY: 'mock-key', ASG_FACTORY_CLI: cli };
  const run = args => spawnSync(process.execPath, [enrichCli, ...args], { env, encoding: 'utf8', timeout: 30_000 });
  const calls = () => {
    const file = join(stateDir, 'calls.jsonl');
    if (!existsSync(file)) return [];
    return readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
  };
  const writeInput = (name, rows) => {
    const file = join(dir, name);
    writeFileSync(file, rows.map(row => JSON.stringify(row)).join('\n') + '\n');
    return file;
  };
  const out = name => readFileSync(join(dir, name), 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
  const progress = work => JSON.parse(readFileSync(join(work, 'progress.json'), 'utf8'));
  const items = work => readdirSync(join(work, 'items')).map(name => JSON.parse(readFileSync(join(work, 'items', name), 'utf8')));
  return { dir, stateDir, cli, env, run, calls, writeInput, out, progress, items };
}

function collectText(dir) {
  let body = '';
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    body += entry.isDirectory() ? collectText(path) : readFileSync(path, 'utf8');
  }
  return body;
}

test('输入归一化兼容多种提取形态，结果严格校对全部对象类型与搜索能力', () => {
  const info = normalizeInput({
    adapterId: 'rail', objects: [{ type: 'station' }, { type: 'ticket' }], search_engines: [{ id: 's' }],
  });
  assert.deepEqual(info, { adapterId: 'rail', types: ['station', 'ticket'], hasSearch: true });
  assert.equal(normalizeInput({ adapterId: 'plain', objects: { station: {} }, search: false }).hasSearch, false);
  assert.equal(normalizeInput({ adapterId: 'plain', objects: [{type:'doc'}], search: [] }).hasSearch, false);
  assert.equal(normalizeInput({ adapterId: 'p', objects: [], provides: ['search'] }).hasSearch, true);
  assert.throws(() => normalizeInput({ adapterId: 'x', objects: [{ type: 'a' }, { type: 'a' }] }), /重复对象类型 a/);

  const base = {
    adapterId: 'rail', name: '铁路客运', description: '查询车站与车票',
    objects: {
      station: { description: '车站信息', aliases: ['车站', 'station'] },
      ticket: { description: '车票信息', aliases: ['车票', 'ticket'] },
    },
    search: { description: '铁路搜索', aliases: ['查铁路', 'rail search'] },
  };
  assert.deepEqual(validateResult(info, base), base);
  const {search, ...withoutSearch} = base;
  assert.deepEqual(validateResult(info,{...withoutSearch,objects:{...base.objects,search}}),base);
  assert.throws(()=>validateResult(info,{...base,objects:{...base.objects,search}}),/未知对象类型 search/);
  assert.throws(() => validateResult(info, { ...base, objects: { station: base.objects.station } }), /缺少对象类型 ticket/);
  assert.throws(() => validateResult(info, {
    ...base, objects: { ...base.objects, extra: { description: '多余', aliases: ['x'] } },
  }), /未知对象类型 extra/);
  assert.throws(() => validateResult(info, { ...base, search: undefined }), /缺少 search/);
  assert.throws(() => validateResult(info, {
    ...base, objects: { ...base.objects, station: { description: '车站', aliases: [] } },
  }), /aliases 需要非空字符串数组/);
  const noSearch = normalizeInput({ adapterId: 'rail', objects: { station: {} } });
  assert.throws(() => validateResult(noSearch, {
    adapterId: 'rail', name: '铁路', description: '车站', objects: { station: { description: '车站', aliases: ['车站'] } }, search: base.search,
  }), /不得输出 search/);
});

test('CLI 一行一次调用、失败重试一次、记录进度与 tokens，--resume 不重复生成', t => {
  const h = harness(t);
  const input = h.writeInput('input.jsonl', [
    { adapterId: 'alpha', objects: [{ type: 'station' }, { type: 'ticket' }], search_engines: [{ id: 'gateway.search:alpha' }] },
    { adapterId: 'beta', objects: { station: {} } },
    { adapterId: 'gamma', objects: [{ type: 'paper' }], provides: ['search'] },
  ]);
  const work = join(h.dir, 'work'), out = join(h.dir, 'out.jsonl');

  const first = h.run(['--input', input, '--out', out, '--work', work, '--jobs', '2', '--limit', '2', '--resume']);
  assert.equal(first.status, 0, first.stderr);
  assert.doesNotMatch(first.stdout, /mock-key/);
  let calls = h.calls();
  assert.deepEqual(calls.map(call => call.id).sort(), ['alpha', 'beta', 'beta']);
  assert.equal(new Set(calls.map(call => call.home)).size, calls.length);
  assert.ok(calls.every(call => !existsSync(call.home)), '临时 HOME 应清理');
  let lines = h.out('out.jsonl');
  assert.deepEqual(lines.map(row => row.adapterId), ['alpha', 'beta']);
  assert.deepEqual(Object.keys(lines[0].objects), ['station', 'ticket']);
  assert.ok(lines[0].search && lines[0].search.description && lines[0].search.aliases.length);
  assert.equal(lines[1].search, undefined);
  assert.deepEqual(h.progress(work).tokens, tokens(3));
  assert.equal(h.progress(work).done, 2);
  const beta = h.items(work).find(item => item.adapterId === 'beta');
  assert.equal(beta.state, 'done');
  assert.deepEqual(beta.attempts.map(attempt => attempt.state), ['failed', 'done']);
  assert.match(beta.attempts[0].reason, /缺少对象类型 station/);

  const second = h.run(['--input', input, '--out', out, '--work', work, '--jobs', '2', '--resume']);
  assert.equal(second.status, 0, second.stderr);
  assert.doesNotMatch(second.stdout, /mock-key/);
  calls = h.calls();
  assert.deepEqual(calls.map(call => call.id).sort(), ['alpha', 'beta', 'beta', 'gamma', 'gamma']);
  lines = h.out('out.jsonl');
  assert.deepEqual(lines.map(row => row.adapterId), ['alpha', 'beta', 'gamma']);
  assert.ok(lines[2].search);
  const gamma = h.items(work).find(item => item.adapterId === 'gamma');
  assert.deepEqual(gamma.attempts.map(attempt => attempt.state), ['failed', 'done']);
  assert.match(gamma.attempts[0].reason, /\[已隐藏\]/);
  const progress = h.progress(work);
  assert.equal(progress.model, 'opencode-go/deepseek-v4.1-flash#high');
  assert.equal(progress.total, 3);
  assert.equal(progress.done, 3);
  assert.equal(progress.failed, 0);
  assert.deepEqual(progress.tokens, tokens(4));

  const third = h.run(['--input', input, '--out', out, '--work', work, '--jobs', '2', '--resume']);
  assert.equal(third.status, 0, third.stderr);
  assert.equal(h.calls().length, 5);
  assert.deepEqual(h.out('out.jsonl').map(row => row.adapterId), ['alpha', 'beta', 'gamma']);
  assert.doesNotMatch(collectText(work) + readFileSync(out, 'utf8') + first.stdout + second.stdout + third.stdout, /mock-key/);
});

test('永久失败只重试一次，退出码非零且不写出失败项或密钥', t => {
  const h = harness(t);
  const input = h.writeInput('input.jsonl', [
    { adapterId: 'bad', objects: [{ type: 'paper' }] },
    { adapterId: 'alpha', objects: [{ type: 'station' }] },
  ]);
  const work = join(h.dir, 'work'), out = join(h.dir, 'out.jsonl');
  const result = h.run(['--input', input, '--out', out, '--work', work, '--jobs', '1', '--timeout', '5']);
  assert.equal(result.status, 1);
  assert.doesNotMatch(result.stdout + result.stderr, /mock-key/);
  const calls = h.calls();
  assert.equal(calls.filter(call => call.id === 'bad').length, 2);
  assert.equal(calls.filter(call => call.id === 'alpha').length, 1);
  assert.deepEqual(h.out('out.jsonl').map(row => row.adapterId), ['alpha']);
  const bad = h.items(work).find(item => item.adapterId === 'bad');
  assert.equal(bad.state, 'failed');
  assert.deepEqual(bad.attempts.map(attempt => attempt.state), ['failed', 'failed']);
  assert.ok(bad.attempts.every(attempt => /\[已隐藏\]/.test(attempt.reason)));
  const progress = h.progress(work);
  assert.equal(progress.done, 1);
  assert.equal(progress.failed, 1);
  assert.deepEqual(progress.tokens, tokens(1));
  const resumed = h.run(['--input', input, '--out', out, '--work', work, '--resume']);
  assert.equal(resumed.status, 1);
  assert.equal(h.calls().length, 3);
  assert.doesNotMatch(collectText(work) + readFileSync(out, 'utf8') + result.stdout + result.stderr, /mock-key/);
});

test('单次调用超时中止并重试一次，超时记录在检查点中', t => {
  const h = harness(t);
  const input = h.writeInput('input.jsonl', [{ adapterId: 'slow', objects: [{ type: 'video' }] }]);
  const work = join(h.dir, 'work'), out = join(h.dir, 'out.jsonl');
  const result = h.run(['--input', input, '--out', out, '--work', work, '--jobs', '1', '--timeout', '1']);
  assert.equal(result.status, 0, result.stderr);
  const calls = h.calls();
  assert.equal(calls.length, 2);
  assert.equal(calls[0].id, 'slow');
  assert.equal(new Set(calls.map(call => call.home)).size, 2);
  const item = h.items(work).find(row => row.adapterId === 'slow');
  assert.equal(item.state, 'done');
  assert.deepEqual(item.attempts.map(attempt => attempt.state), ['failed', 'done']);
  assert.match(item.attempts[0].reason, /超时/);
  assert.deepEqual(h.out('out.jsonl').map(row => row.adapterId), ['slow']);
  assert.deepEqual(h.progress(work).tokens, tokens(1));
});
