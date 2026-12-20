import {test} from 'node:test';
import assert from 'node:assert/strict';
import {generationReady,plan, resultOf} from '../factory/dispatch.mjs';
import {available} from '../factory/allowance.mjs';

test('任意一种 Go 额度用完或未知时不派发',()=>{
  const ok={status:'ok',percent:20};
  const usage={rolling:ok,weekly:ok,monthly:ok};
  assert.equal(available(usage),true);
  assert.equal(available({...usage,weekly:{...ok,percent:100}}),false);
  assert.equal(available({...usage,monthly:null}),false);
  assert.equal(available({...usage,rolling:{...ok,status:'rate-limited'}}),false);
});

const candidates=Array.from({length:1000},(_,i)=>({adapterId:`demo-${i}`,domain:`group-${i%10}`}));
test('北京时间 08:10 前禁止派发，之后仅允许完整唯一名单',()=>{
  const cutoff=Date.parse('2026-12-21T00:10:00Z');
  assert.equal(generationReady(cutoff-1,candidates),false);
  assert.equal(generationReady(cutoff,candidates),true);
  assert.equal(generationReady(cutoff+1,candidates.slice(1)),false);
  assert.equal(generationReady(cutoff+1,[...candidates.slice(1),candidates[2]]),false);
});
test('首组平衡来源，排除已有、已尝试和无效的 ID；每轮至多 100 个',()=>{
  const source=[{adapterId:'../xx'},...candidates];
  const progress=[{adapterId:'demo-0',state:'failed'},{adapterId:'demo-1',state:'generated'}];
  const first=plan(source,progress,10);
  assert.deepEqual(new Set(first),new Set(candidates.slice(2,12).map(c=>c.adapterId)));
  assert.equal(plan(source,[],1000).length,100);
  assert.deepEqual(plan(source,candidates,100),[]);
});
test('凭据缺失仍交付，模型额度受限与交付失败分开记账',()=>{
  assert.equal(resultOf({},true,{status:'untested',reason:'missing_credentials'}).state,'generated');
  assert.equal(resultOf({reason:'quota'},false).state,'paused');
  assert.equal(resultOf({},false).state,'failed');
});
