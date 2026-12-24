import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

// 用本地 git 和 CLI 替身覆盖任务并行、失败反馈和重试统计，不消耗模型额度。
test('并行任务按各自工作区修复，汇总首轮和重试分母', {
  skip: process.platform === 'win32' || !process.env.ASG_GATEWAY_ROOT,
}, t => {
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
if (!prompt.includes(task.repo) || !process.argv.includes('opencode-go/deepseek-v4.1-flash')) process.exit(2);
const write = (p,v) => fs.writeFileSync(p,JSON.stringify(v));
console.log(JSON.stringify({type:'step_finish',part:{tokens:{input:1,output:2}}}));
if (id.endsWith('-two') && !fs.existsSync('failure.json')) process.exit(0);
write('deployment.json',{fullyRemote:true});
write('dependency.dag.json',{nodes:[{id:'remote',kind:'remote',dependsOn:[]}]});
write('business.dag.json',{nodes:[{id:'doc',kind:'object',type:'doc',ref:id+'@doc=42',dependsOn:[]}]});
write('adapter/asg-extension.json',{id,api_version:2,version:'1.0.0',name:id,provides:[],entry:'index.mjs',services:['mcp'],objects:[{type:'doc',schema:{type:'object'}}]});
write('adapter/gateway.yaml',{search:{sources:{get_doc:{type:'mcp',adapter_only:true,tool:'get',transport:{type:'http',url:'https://example.org/mcp'}}}},extensions:{[id]:{mcp_sources:['get_doc']}}});
fs.writeFileSync('adapter/index.mjs',"export async function resolve(address,options,ctx){return {type:'doc',data:await ctx.mcp.call('get_doc',{address})}};");
fs.writeFileSync('adapter/README.md',id);
`, {mode:0o755});
  const env = {...process.env, PATH:`${root}:${process.env.PATH}`, GIT_CONFIG_COUNT:'2'};
  const urls = ['one','two'].map((name,i) => {
    const url = `https://github.com/example/${name}.git`;
    env[`GIT_CONFIG_KEY_${i}`] = `url.file://${origin}.insteadOf`;
    env[`GIT_CONFIG_VALUE_${i}`] = url;
    return `${url}#${sha}`;
  });
  const work = join(root,'results');
  execFileSync(process.execPath,[resolve('factory/pipeline.mjs'),'run',...urls,'--jobs','2','--work',work],{env});
  const summary = JSON.parse(readFileSync(join(work,'summary.json')));
  assert.equal(summary.first,'1/2 (50.00%)');
  assert.equal(summary.retry,'1/1 (100.00%)');
  assert.equal(summary.cumulative,'2/2 (100.00%)');
  assert.equal(summary.replay,'0/2 (0.00%)');
  assert.equal(JSON.parse(readFileSync(join(work,'example-two/generation.json'))).attempts.length,2);
});
