import assert from 'node:assert/strict';
import test from 'node:test';
import {assemble} from '../factory/check.mjs';
import {finalizeReport} from '../factory/verify/report.mjs';

test('将独立来源映射装配为正式来源配置，保留绑定',()=>{
  const sources={a:{tool:'read'}};
  const extensions={demo:{mcp_sources:['a']}};
  const config=assemble({sources,extensions});
  assert.deepEqual(config,{search:{sources},extensions});
  assert.equal(assemble(config),config);
});

test('清单与发现成功不等于业务验收通过',()=>{
  const report={checks:[{kind:'object-discover',status:'passed'},{kind:'manifest',status:'passed'}]};
  assert.equal(finalizeReport(report,10).status,'untested');
  report.checks.push({kind:'object-resolve',status:'failed'});
  assert.equal(finalizeReport(report,20).status,'failed');
  report.checks.push({kind:'object-resolve',status:'passed'});
  assert.equal(finalizeReport(report,30).status,'partial');
});
