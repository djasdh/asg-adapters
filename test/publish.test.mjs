import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync,readFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {execFileSync} from 'node:child_process';

test('单产物平铺时按 ID 收录；同轮缺失的任务不能共用一个产物',t=>{
  const cwd=mkdtempSync(join(tmpdir(),'asg-test-'));
  t.after(()=>rmSync(cwd,{recursive:true,force:true}));
  const ids=['alpha','beta'];
  mkdirSync(join(cwd,'batches/001'),{recursive:true});
  mkdirSync(join(cwd,'.out'));
  writeFileSync(join(cwd,'batches/001/seeds.jsonl'),ids.map(adapterId=>JSON.stringify({adapterId})).join('\n'));
  writeFileSync(join(cwd,'.out/generation.json'),JSON.stringify({adapterId:'beta'}));
  writeFileSync(join(cwd,'.out/gateway.yaml'),'search: {sources: {web1: {input: {query: q}, output: {items: items}}}}');
  execFileSync(process.execPath,[resolve('factory/publish.mjs')],{cwd,env:{TASKS:JSON.stringify(ids)}});
  const result=JSON.parse(readFileSync(join(cwd,'catalog/index.json')));
  assert.deepEqual(result.map(x=>x.adapterId),['beta']);
});
