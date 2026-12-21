import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import test from 'node:test';
import {assemble} from '../factory/check.mjs';
import {buildProbeScript} from '../factory/verify/probe.mjs';
import {finalizeReport} from '../factory/verify/report.mjs';
import {bindUpstream} from '../factory/verify/setup.mjs';

test('验收只绑定当前来源引用的凭据，不能替换已有运行环境',t=>{
  const before=process.env.PATH;
  t.after(()=>{delete process.env.ASG_TEST_KEY;});
  const demo={transport:{env:{token:'env:ASG_TEST_KEY',path:'env:PATH'}}};
  bindUpstream({search:{sources:{demo}}},JSON.stringify({ASG_TEST_KEY:'sample',PATH:'x',UNRELATED_TEST_VAR:'oops'}));
  assert.equal(process.env.ASG_TEST_KEY,'sample');
  assert.equal(process.env.PATH,before);
  assert.equal(process.env.UNRELATED_TEST_VAR,undefined);
});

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

test('独立读取示例须命中声明的对象类型，不能用父对象冒充字幕',()=>{
  const probe=buildProbeScript({
    plugin_id:'demo',expected_objects:['video.subtitle','video','video.comments'],
    expect_objects:true,expect_search:false,max_object_examples:2,
  });
  const fixture=`
def discover(plugin, **kwargs):
    return [dict(tool='object', sourceId=plugin, capability=dict(type=t, examples=[plugin+'@'+t+'=1']))
            for t in ('video.subtitle', 'video', 'video.comments')]

def fetch(ref):
    return dict(ref=ref, type='video', data={'id': 1})
`;
  const output=execFileSync(process.env.ASG_PYTHON || 'python3',['-c',fixture+probe],{encoding:'utf8'});
  const {checks}=JSON.parse(output);
  assert.deepEqual(checks.filter(c=>c.kind==='object-resolve'),[
    {kind:'object-resolve',status:'failed',ref:'demo@video.subtitle=1',code:'OBJECT_TYPE_MISMATCH'},
    {kind:'object-resolve',status:'passed',ref:'demo@video=1'},
    {kind:'object-resolve',status:'untested',ref:'demo@video.comments=1',code:'EXAMPLE_LIMIT'},
  ]);
});
