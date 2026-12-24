import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { probe } from '../factory/probe.mjs';
import { check } from '../factory/pipeline.mjs';
import { install } from '../factory/install.mjs';

// 无外网：上游工具根据参数返回不同内容，分别检验原始观测、运行包和正式网关执行。
const server = `import { createInterface } from 'node:readline';
for await (const line of createInterface({ input: process.stdin })) {
  const {id, method, params} = JSON.parse(line);
  if (id === undefined) continue;
  const result = method==='initialize'
    ? {protocolVersion:params.protocolVersion, capabilities:{tools:{}}, serverInfo:{name:'inventory',version:'1'}}
    : method==='tools/list' ? {tools:[{name:'lookup',inputSchema:{type:'object'}}]}
    : {content:[],structuredContent:{title:'article-'+params.arguments.id}};
  console.log(JSON.stringify({jsonrpc:'2.0',id,result}));
}`;
const adapter = `export async function resolve(address, options, ctx) {
  const id = address.slice(5);
  const out = await ctx.mcp.call('lookup', {id});
  return {type:'item',data:out.structuredContent};
}
export const engine = {
  id:'gateway.search:inventory', group:'gateway.search', name:'inventory', displayName:'库存',
  capabilities:()=>[{category:'general',requiresQuery:true,examples:['1']}],
  runtime:{kind:'search',async search(query, options, ctx){
    const out = await ctx.mcp.call('lookup',{id:query});
    return {ok:true,latencyMs:1,results:[{ref:'inventory@item='+query,text:out.structuredContent.title}]};
  }}
}`;
const fixture = async t => {
  const cwd = await mkdtemp(join(tmpdir(), 'asg-test-'));
  t.after(() => rm(cwd, {recursive:true,force:true}));
  const put = (name, value) => writeFile(join(cwd,name), typeof value === 'string' ? value : JSON.stringify(value));
  await mkdir(join(cwd,'adapter'));
  const bind = async fullyRemote => {
    await put('deployment.json', {fullyRemote});
    const transport = fullyRemote ? {type:'http',url:'https://example.org/mcp'} : {type:'stdio',runtime:'upstream'};
    await put('dependency.dag.json',{nodes:fullyRemote ? [{id:'remote',kind:'remote',dependsOn:[]}] : [
      {id:'service',kind:'local',dependsOn:['app'],steps:[{op:'assemble',kind:'node',entry:'app.mjs'}]},
      {id:'app',kind:'build',dependsOn:[],steps:[{op:'node',entry:'demo.mjs'}]},
    ]});
    await put('adapter/gateway.yaml',{ search:{sources:{lookup:{type:'mcp',adapter_only:true,tool:'lookup',transport}}},
      extensions:{inventory:{mcp_sources:['lookup']}} });
  };
  await bind(false);
  await put('task.json',{adapterId:'inventory',repo:'test/inventory'});
  await put('demo.mjs', server);
  await put('adapter/index.mjs', adapter);
  await put('adapter/README.md', '# 本地测试');
  await put('adapter/asg-extension.json',{api_version:2,id:'inventory',name:'库存',version:'1.0.0',entry:'index.mjs',
    provides:['search'],search_engines:[{id:'gateway.search:inventory',name:'库存'}],services:['mcp'],objects:[{type:'item',schema:{type:'object'},ref_syntax:'inventory@item=<id>',examples:['inventory@item=1']}]});
  const trace = await probe({op:'observe', transport:{type:'stdio',command:process.execPath,args:['demo.mjs']},
    tool:'lookup',source:'lookup',node:{id:'detail',kind:'object',type:'item'},
    cases:['1','2'].map(id=>({ref:`inventory@item=${id}`,args:{id}})),
    markers:[{from:'structuredContent.title',to:'data.title'}]}, cwd);
  assert.equal(trace.error, undefined);
  assert.deepEqual(trace.value.evidence, ['detail-0','detail-1']);
  const search = await probe({op:'observe', transport:{type:'stdio',command:process.execPath,args:['demo.mjs']},
    tool:'lookup',source:'lookup',node:{id:'lookup',kind:'search',type:'item'},
    cases:['1','2'].map(query=>({query,args:{id:query}})),markers:[{from:'structuredContent.title',to:'results.0.text'}]},cwd);
  assert.equal(search.error,undefined);
  return {cwd, put, bind};
};

test('实际扰动上游产生两组实验；错误适配器固定 ID 时在第二组被拒绝', async t => {
  const {cwd,put,bind} = await fixture(t);
  await bind(true);
  await put('adapter/index.mjs',adapter.replace('out.structuredContent', '{title:"article-"+id}'));
  await assert.rejects(check(cwd), /MARKER_MISMATCH/);
  await put('adapter/index.mjs',adapter.replace('address.slice(5)', '"1"'));
  await assert.rejects(check(cwd), /detail-1/);
  await put('deployment.json',{fullyRemote:null});
  await assert.rejects(check(cwd), /DEPLOYMENT_UNDECIDED/);
});

test('本地按图构建、解包、ASG 正式安装和冷读；迁移后离线复用；远端跳过构建',
  {skip: !process.env.ASG_GATEWAY_ROOT}, async t => {
    const {cwd,bind} = await fixture(t);
    const report = await check(cwd,{smoke:true,rebuild:true});
    assert.equal(report.inspections[0].status,'passed');
    assert.equal(report.gateway.smoke[0].status,'executed');
    assert.equal(report.gateway.smoke[1].status,'executed');
    assert.equal(report.replay.status,'passed');
    assert.deepEqual(report.plan.dependencyOrder,['app','service']);
    await rm(join(cwd,'runtime'),{recursive:true});
    await rm(join(cwd,'demo.mjs'));
    const args = [join(cwd,'delivery'),join(cwd,'new root'),process.env.ASG_GATEWAY_ROOT];
    const first = await install(...args,{testRoot:true,smoke:true});
    assert.equal(first.smoke[0].status,'executed');
    assert.equal((await install(...args)).ack.changed,false);
    await bind(true);
    const remote = await check(cwd,{rebuild:true});
    assert.equal(remote.runtime,undefined);
    assert.equal(remote.gateway.ack.loaded,true);
    assert.ok(!JSON.parse(await readFile(join(cwd,'delivery/delivery.json'))).runtime);
  });
