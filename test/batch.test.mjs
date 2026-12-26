import { test } from 'node:test';
import { infrastructureFailure } from '../factory/runner.mjs';
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const pipeline = resolve('factory/pipeline.mjs');
const json = file => JSON.parse(readFileSync(file));

// 用本地 git 和 CLI 替身覆盖任务并行、失败反馈和重试统计，不消耗模型额度。
function fixture(t, names = ['one','two']) {
  const root = mkdtempSync(join(tmpdir(), 'asg-batch-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const origin = join(root, 'source');
  mkdirSync(origin);
  function git(...args) { return execFileSync('git', args, { cwd:origin, encoding:'utf8' }).trim(); }
  git('init', '-q');
  git('-c', 'user.name=test', '-c', 'user.email=test@example.org', 'commit', '--allow-empty', '-qm', 'fixture');
  const sha = git('rev-parse','HEAD');
  writeFileSync(join(root, 'opencode'), `#!/usr/bin/env node
const fs = require('node:fs');
const task = JSON.parse(fs.readFileSync('task.json'));
const prompt = fs.readFileSync(0,'utf8');
const id = task.adapterId;
if (!prompt.includes(task.repo) || !process.argv.includes(task.model)) process.exit(2);
if (!process.argv.includes('--archived') || !process.argv.includes('--standalone')) process.exit(3);
if (process.env.OPENCODE_SESSION_ID || process.env.OPENCODE_CONFIG || process.env.OPENCODE_API_KEY !== 'factory-test') process.exit(4);
if (!process.env.XDG_DATA_HOME.startsWith(process.env.HOME+'/') || process.env.XDG_DATA_HOME.includes('personal')) process.exit(5);
if (process.env.ASG_FACTORY_MODEL_KEY || !process.env.OPENCODE_DB.startsWith(process.env.XDG_DATA_HOME+'/')) process.exit(6);
if (!process.env.TMPDIR.startsWith(process.env.HOME+'/') || !fs.existsSync(process.env.TMPDIR)) process.exit(7);
fs.writeFileSync('worker-home.txt', process.env.HOME);
const write = (p,v) => fs.writeFileSync(p,JSON.stringify(v));
console.log(JSON.stringify({type:'tool_use',part:{tool:'shell',state:{status:'error',input:'private-arguments'}}}));
console.log(JSON.stringify({type:'step_finish',part:{tokens:{input:1,output:2}}}));
if (id.endsWith('-two') && !fs.existsSync('failure.json')) process.exit(0);
write('deployment.json',{fullyRemote:true});
write('dependency.dag.json',{nodes:[{id:'remote',kind:'remote',dependsOn:[]}]});
write('business.dag.json',{nodes:[{id:'doc',kind:'object',type:'doc',ref:id+'@doc=42',dependsOn:[]}]});
write('adapter/asg-extension.json',{id,api_version:2,version:'1.0.0',name:'知识库文档',description:'按编号读取知识库文档内容',provides:[],entry:'index.mjs',services:['mcp'],objects:[{type:'doc',description:'按文档编号读取标题及正文',aliases:['文档详情','document'],ref_syntax:id+'@doc=<id>',examples:[id+'@doc=42'],schema:{type:'object'}}]});
write('adapter/gateway.yaml',{search:{sources:{get_doc:{type:'mcp',adapter_only:true,tool:'get',transport:{type:'http',url:'https://example.org/mcp'}}}},extensions:{[id]:{mcp_sources:['get_doc']}}});
fs.writeFileSync('adapter/index.mjs',"export async function resolve(address,options,ctx){return {type:'doc',data:await ctx.mcp.call('get_doc',{address})}};");
fs.writeFileSync('adapter/README.md',id);
`, {mode:0o755});
  const env = {...process.env, ASG_FACTORY_CLI:join(root, 'opencode'), ASG_FACTORY_MODEL_KEY:'factory-test',
    OPENCODE_SESSION_ID:'personal', OPENCODE_CONFIG:'personal', OPENCODE_DB:'/personal/db', XDG_DATA_HOME:'/personal', GIT_CONFIG_COUNT:String(names.length)};
  if (!env.ASG_GATEWAY_ROOT) {
    env.ASG_GATEWAY_ROOT = join(root, 'gateway');
    mkdirSync(join(root, 'gateway/dist/cli'), { recursive: true });
    writeFileSync(join(root, 'gateway/dist/cli/asg.js'), 'process.exit(1)');
  }
  const urls = names.map((name,i) => {
    const url = `https://github.com/example/${name}.git`;
    env[`GIT_CONFIG_KEY_${i}`] = `url.file://${origin}.insteadOf`;
    env[`GIT_CONFIG_VALUE_${i}`] = url;
    return `${url}#${sha}`;
  });
  const work = join(root,'results');
  const args = [pipeline, 'run', ...urls, '--work', work];
  const fake = code => writeFileSync(env.ASG_FACTORY_CLI, `#!/usr/bin/env node\nconst fs=require('node:fs');fs.readFileSync(0);\n${code}`);
  return { env, work, args, fake, cwd: join(work, 'example-' + names[0]) };
}

test('网关清单反例交给模型修复，缺少网关和进程资源错误不消耗修复预算', () => {
  const rejected = Error('Command failed: node dist/cli/asg.js --root /tmp/x python -c ... AsgError: provides 含 search，但 engine.id 必须等于 group:name');
  assert.equal(infrastructureFailure(rejected), false);
  assert.equal(infrastructureFailure(Error('请提供已编译的 ASG 目录')), true);
  assert.equal(infrastructureFailure(Object.assign(Error('spawn'), { syscall: 'spawn node' })), true);
  assert.equal(infrastructureFailure(rejected, true), true);
});

test('并行任务按各自工作区修复，汇总首轮和重试分母', {
  skip: process.platform !== 'linux' || !process.env.ASG_GATEWAY_ROOT,
}, t => {
  const { env, work, args, cwd } = fixture(t);
  execFileSync(process.execPath,[...args,'--jobs','2'],{env});
  const summary = JSON.parse(readFileSync(join(work,'summary.json')));
  assert.equal(summary.first,'1/2 (50.00%)');
  assert.equal(summary.retry,'1/1 (100.00%)');
  assert.equal(summary.cumulative,'2/2 (100.00%)');
  assert.equal(summary.replay,'0/2 (0.00%)');
  assert.equal(summary.tokens.steps,3);
  assert.equal(JSON.parse(readFileSync(join(work,'example-two/generation.json'))).attempts.length,2);
  const homes = ['example-one','example-two'].map(id=>readFileSync(join(work,id,'worker-home.txt'),'utf8'));
  assert.notEqual(homes[0], homes[1]);
  assert.ok(homes.every(home => home.startsWith(join(work,'.workers/')) && !existsSync(home)));
  assert.equal(json(join(cwd, 'report.json')).strict, true);
  const withoutKey = { ...env, ASG_FACTORY_MODEL_KEY:'' };
  execFileSync(process.execPath,[...args,'--resume'],{env:withoutKey});
  assert.deepEqual(JSON.parse(readFileSync(join(work,'summary.json'))),summary);
  const file = join(cwd, 'generation.json');
  const prior = json(file);
  writeFileSync(file, JSON.stringify({...prior, state:'running', phase:'check'}));
  rmSync(join(cwd,'delivery'), {recursive:true});
  execFileSync(process.execPath,[...args,'--resume'],{env:withoutKey});
  assert.equal(json(file).recovered, true);
  assert.deepEqual(json(join(work,'summary.json')).recovered,['example-one']);
  assert.equal(json(join(work,'summary.json')).tokens.steps,3);
  assert.deepEqual(json(file).usage, prior.usage);
  assert.equal(json(file).state, 'generated');
  assert.ok(existsSync(join(cwd,'delivery/delivery.json')));
  execFileSync(process.execPath,[pipeline,'check',cwd,'--strict'],{env:withoutKey});
  assert.equal(json(join(cwd,'report.json')).strict, true);
});

const linux = { skip: process.platform !== 'linux' };
const events = `
console.log(JSON.stringify({type:'tool_use',part:{tool:'shell',state:{status:'error',input:'private-arguments'}}}));
console.log(JSON.stringify({type:'step_finish',part:{tokens:{input:1,output:2}}}));`;

test('修复轮一次收到所有字段错误，跨子进程后仍有完整路径，且未泄露模型密钥', linux, t => {
  const {env,args,cwd,fake} = fixture(t,['many']);
  fake(`${events}
    if (fs.existsSync('failure.json')) {
      fs.copyFileSync('failure.json','received.json');
      process.exit(1);
    }
    const inputSources = Object.fromEntries(Array.from({length:120},(_,i)=>['param_'+i,{kind:'user'}]));
    fs.writeFileSync('business.dag.json', JSON.stringify({nodes:[
      {id:'one',type:'book',kind:'object',ref:'example-many@book=1',dependsOn:[],inputSources},
      {id:'two',type:'book',kind:'object',ref:'example-many@book=2',dependsOn:[process.env.OPENCODE_API_KEY]}
    ]}));`);
  const run = spawnSync(process.execPath,[...args,'--retries','1'],{env,encoding:'utf8'});
  assert.equal(run.status,1);
  const received=json(join(cwd,'received.json'));
  assert.equal(received.issues.filter(i=>i.code==='INPUT_SOURCE_INVALID').length,120);
  assert.ok(received.issues.some(i=>i.path==='nodes[0].inputSources.param_119.description'));
  assert.ok(received.blocked.some(b=>b.check==='replay'));
  assert.doesNotMatch(JSON.stringify(received) + run.stdout,/factory-test/);
});

test('修复轮收到独立对照确认的来源键、注入值、实际结果和阶段',{
  skip: process.platform !== 'linux' || !process.env.ASG_GATEWAY_ROOT,
},t=>{
  const { env, args, cwd }=fixture(t,['source']);
  const original=readFileSync(env.ASG_FACTORY_CLI,'utf8');
  writeFileSync(env.ASG_FACTORY_CLI, original+`
if(fs.existsSync('failure.json')){
  fs.copyFileSync('failure.json','received.json');
  process.exit(1);
}
const graph=JSON.parse(fs.readFileSync('business.dag.json'));
graph.nodes[0].evidence=['detail'];
write('business.dag.json',graph);
const call={source:'get_doc',args:{address:'doc=42'}};
write('experiments/detail.json',{id:'detail',node:'doc',op:'resolve',ref:id+'@doc=42',simulated:true,
  mocks:[{...call,result:{unread:'标题',used:'标题'}}],
  observed:{markers:[{from:'unread',to:'data.used'}]},expect:{calls:[call],markers:[{path:'data.used',equals:'标题'}]}});
  `);
  const run=spawnSync(process.execPath,[...args,'--retries','1'],{env,encoding:'utf8'});
  assert.equal(run.status,1);
  const feedback=json(join(cwd,'received.json'));
  assert.equal(feedback.issues.length,1);
  const item=feedback.issues[0];
  assert.equal(item.code,'PERTURBATION_SOURCE_MISMATCH');
  assert.equal(item.phase,'perturbation');
  assert.equal(item.declaredSource,'unread');
  assert.equal(item.detectedSource,'used');
  assert.equal(item.actual,'标题');
  assert.notEqual(item.actual,item.injected);
  assert.equal(item.expected,item.injected);
  assert.equal(feedback.sourceHints[0].candidate,'used');
});

test('修复时 CLI 异常不重做；从本轮 SQLite 补齐最后一步，不重复跨轮和流式用量', linux, t => {
  const { env, cwd, args, fake } = fixture(t, ['broken']);
  fake(`${events}
    const db = new (require('node:sqlite').DatabaseSync)(process.env.OPENCODE_DB);
    db.exec('CREATE TABLE session_message(seq INTEGER, type TEXT, data TEXT)');
    const insert = db.prepare('INSERT INTO session_message VALUES (?, ?, ?)');
    const repair = fs.existsSync('failure.json');
    for (const n of (repair ? [1,2] : [1])) insert.run(n,'assistant',JSON.stringify({tokens:{input:n,output:n*2}}));
    db.close();
    if (!repair) process.exit(0);
    console.log(JSON.stringify({type:'error',error:{message:'服务不可用 ' + process.env.OPENCODE_API_KEY}}));
    process.exitCode=1;`);
  const run = spawnSync(process.execPath, [...args,'--retries','3'], {env,encoding:'utf8'});
  assert.equal(run.status, 1);
  const result = json(join(cwd, 'generation.json'));
  assert.equal(result.attempts.length, 2);
  assert.deepEqual(result.attempts[1].tools, {shell:{calls:1,errors:1}});
  assert.deepEqual(result.usage, [[{input:1,output:2}],[{input:1,output:2},{input:2,output:4}]]);
  assert.match(result.reason, /服务不可用/);
  assert.doesNotMatch(JSON.stringify(result) + run.stdout, /factory-test|private-arguments/);
});

test('续跑保留耗尽修复预算的失败项，提高预算只补新增的一轮', linux, t => {
  const { env, cwd, args, fake, work } = fixture(t, ['invalid']);
  env.ASG_FACTORY_VARIANT = 'high';
  fake(`${events}\nfs.appendFileSync('rounds', 'x');`);
  const file = join(cwd,'generation.json');
  const run = (...extra) => assert.equal(spawnSync(process.execPath,[...args,...extra],{env}).status,1);
  run('--retries','1');
  const prior = json(file);
  assert.equal(prior.attempts.length,2);
  assert.equal(json(join(cwd,'task.json')).model,'opencode-go/deepseek-v4.1-flash#high');
  assert.equal(prior.retryable,true);
  run('--resume','--retries','1');
  assert.deepEqual(json(file),prior);
  assert.deepEqual(json(join(work,'results.json')),[prior]);
  run('--resume','--retries','2');
  assert.equal(readFileSync(join(cwd,'rounds'),'utf8'),'xxx');
  assert.equal(json(file).usage.length,3);
  assert.deepEqual(json(file).attempts.slice(0,2),prior.attempts);
});

test('单项超时回收忽略 SIGTERM 的独立子进程，保留已消费的 Token', linux, t => {
  const { env, cwd, args, fake } = fixture(t, ['hung']);
  fake(`${events}
    const script = "process.on('SIGTERM',()=>{});require('node:fs').writeFileSync('pid',String(process.pid));setInterval(()=>{},1000)";
    require('node:child_process').spawn(process.execPath, ['-e',script], {detached:true,stdio:'ignore'});
    setInterval(()=>{},1000);`);
  const run = spawnSync(process.execPath, [...args,'--timeout','2'], { env, timeout:10000 });
  assert.equal(run.status,1);
  const result = json(join(cwd,'generation.json'));
  assert.match(result.reason,/超时/);
  assert.deepEqual(result.usage, [[{input:1,output:2}]]);
  const pid = readFileSync(join(cwd,'pid'),'utf8');
  if (existsSync(`/proc/${pid}/stat`)) assert.match(readFileSync(`/proc/${pid}/stat`,'utf8'),/\) Z /);
});

test('并发续跑互斥，SIGTERM 中断后落盘并释放锁，不领取下一项', linux, async t => {
  const { env, cwd, args, work, fake } = fixture(t);
  fake(`${events}\nsetInterval(()=>{},1000);`);
  const run = spawn(process.execPath, [...args,'--jobs','1','--timeout','15'], {env});
  const done = once(run,'exit');
  t.after(() => run.kill());
  const file = join(cwd,'generation.json');
  for (let i=0; i<100 && !(existsSync(file) && json(file).usage[0]?.length); i++) await delay(50);
  assert.equal(json(file).state, 'running');
  assert.deepEqual(json(file).usage, [[{input:1,output:2}]]);
  const other = spawnSync(process.execPath, [...args,'--resume','--timeout','1'], {env,encoding:'utf8'});
  assert.match(other.stderr,/批次正在运行/);
  run.kill('SIGTERM');
  assert.deepEqual(await done,[143,null]);
  assert.match(json(file).reason,/SIGTERM/);
  assert.equal(json(file).attempts[0].tools.shell.calls,1);
  assert.deepEqual(json(join(work,'summary.json')).pending,['example-two']);
  assert.equal(existsSync(join(work,'example-two')),false);
  assert.equal(spawnSync('flock',['-n',join(work,'resume.lock'),'true']).status,0);
});

test('模型额度中止保留原尝试并暂停队列；换模型续跑不重做已验收交付', {
  skip: process.platform !== 'linux' || !process.env.ASG_GATEWAY_ROOT,
}, t => {
  const { env, work, args, cwd, fake } = fixture(t, ['quota','done']);
  fake(`
    console.log(JSON.stringify({type:'error',error:{type:'provider.rate-limit',message:'usage_limit_reached'}}));
  `);
  // 第一个任务暂停后不再领取第二个；外部堵塞不消耗修复预算。
  const first = spawnSync(process.execPath,[...args,'--jobs','1','--retries','0'],{env,encoding:'utf8'});
  assert.equal(first.status,0, first.stderr + first.stdout);
  assert.equal(json(join(cwd,'generation.json')).state,'paused');
  assert.equal(json(join(cwd,'generation.json')).attempts.length,1);
  assert.equal(json(join(cwd,'generation.json')).usage[0].length,0);
  assert.deepEqual(json(join(work,'summary.json')).pending,['example-done']);
  assert.equal(existsSync(join(work,'example-done')),false);
  // 旧记录中的额度错误也视为暂停；可切换模型复用全部现有文件再继续。
  const pause = json(join(cwd,'generation.json'));
  pause.state='failed'; pause.attempts[0].state='failed'; pause.attempts[0].reason='OpenCode：The usage limit has been reached';
  writeFileSync(join(cwd,'generation.json'),JSON.stringify(pause));
  fake(`
    const write = (p,v) => fs.writeFileSync(p,JSON.stringify(v));
    console.log(JSON.stringify({type:'step_finish',part:{tokens:{input:1,output:2}}}));
    write('deployment.json',{fullyRemote:true});
    write('dependency.dag.json',{nodes:[{id:'remote',kind:'remote',dependsOn:[]}]});
    write('business.dag.json',{nodes:[{id:'doc',kind:'object',type:'doc',ref:'example-quota@doc=42',dependsOn:[]}]});
    write('adapter/asg-extension.json',{id:'example-quota',api_version:2,version:'1.0.0',name:'知识库',description:'按编号读取知识库',provides:[],entry:'index.mjs',services:['mcp'],objects:[{type:'doc',description:'按文档编号读取标题及正文',aliases:['文档详情'],ref_syntax:'example-quota@doc=<id>',examples:['example-quota@doc=42'],schema:{type:'object'}}]});
    write('adapter/gateway.yaml',{search:{sources:{get_doc:{type:'mcp',adapter_only:true,tool:'get',transport:{type:'http',url:'https://example.org/mcp'}}}},extensions:{'example-quota':{mcp_sources:['get_doc']}}});
    fs.writeFileSync('adapter/index.mjs',"export async function resolve(address,options,ctx){return {type:'doc',data:await ctx.mcp.call('get_doc',{address})}};");
    fs.writeFileSync('adapter/README.md','example-quota');
  `);
  const newEnv = {...env, ASG_FACTORY_MODEL:'other/model', ASG_FACTORY_VARIANT:'low'};
  const second = spawnSync(process.execPath,[...args,'--jobs','1','--retries','0','--resume'],{env:newEnv,encoding:'utf8'});
  assert.equal(second.status,1);
  const after = json(join(cwd,'generation.json'));
  assert.equal(after.state,'generated',JSON.stringify(after)); assert.equal(after.model,'other/model#low');
  assert.equal(after.attempts.length,1); assert.equal(after.usage.length,1);
  assert.equal(after.usage[0].length,1);
  assert.equal(existsSync(join(cwd,'delivery/delivery.json')),true);
  assert.equal(existsSync(join(work,'example-done/kit.jsonl')),false);
  // 另一项因测试网关替身失败，但已生成的交付在再次换模型时仍不重做。
  const again = spawnSync(process.execPath,[...args,'--jobs','1','--retries','0','--resume'],{env:{...env,ASG_FACTORY_MODEL:'another/model'},encoding:'utf8'});
  assert.equal(again.status,1);
  assert.equal(json(join(cwd,'generation.json')).model,'other/model#low');
});

test('无环境密钥时不启动 CLI，prepare 仍可运行且保留模型档位', linux, t => {
  const { env, cwd, args } = fixture(t, ['offline']);
  env.ASG_FACTORY_MODEL_KEY = '';
  env.ASG_FACTORY_MODEL = 'dconnect/gpt-6.2-sol';
  env.ASG_FACTORY_VARIANT = 'high';
  env.OPENCODE_API_KEY = 'personal';
  const run = spawnSync(process.execPath,args,{env,encoding:'utf8'});
  assert.equal(run.status,1);
  assert.match(run.stderr,/ASG_FACTORY_MODEL_KEY/);
  assert.equal(existsSync(cwd),false);
  execFileSync(process.execPath,[pipeline,'prepare',args[2].split('#')[0],...args.slice(3)],{env});
  assert.equal(json(join(cwd,'task.json')).model,'dconnect/gpt-6.2-sol#high');
  assert.equal(json(join(cwd,'task.json')).revision,args[2].split('#')[1]);
  assert.equal(existsSync(join(cwd,'worker-home.txt')),false);
});
