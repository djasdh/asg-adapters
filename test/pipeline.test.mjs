import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { probe } from '../factory/probe.mjs';
import { check, newAdapterId } from '../factory/pipeline.mjs';
import { kit } from '../factory/kit.mjs';
import { bindingDiff, contrast } from '../factory/contrast.mjs';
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
  capabilities:()=>[{category:'other',requiresQuery:true,description:'按货号搜索库存商品',aliases:['商品查询'],examples:['1']}],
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
    provides:['search'],search_engines:[{id:'gateway.search:inventory',name:'库存'}],services:['mcp'],
    objects:[{type:'item',description:'根据货号读取商品标题',aliases:['库存商品'],schema:{type:'object'},ref_syntax:'inventory@item=<id>',examples:['inventory@item=1']}]});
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

test('新仓库去掉协议词并在超长名称截断时保留唯一后缀', () => {
  assert.equal(newAdapterId('Example/mcp-news-server'), 'example-news');
  const long = 'team/' + 'abc'.repeat(30);
  assert.notEqual(newAdapterId(long+'a'),newAdapterId(long+'b'));
  assert.equal(newAdapterId(long).length,64);
});

test('生成工具按图构建、自动绑定、精简差异，完整观测仍可复核', async t => {
  const {cwd} = await fixture(t);
  const build = await kit({op:'build'},cwd);
  assert.equal(build.status, 'passed');
  assert.deepEqual(build.tools.map(t=>t.name), ['lookup']);
  assert.deepEqual(build.inspections,[{source:'lookup',status:'passed'}]);
  const result = await kit({op:'perturb',tool:'lookup',inputs:[{id:'A'},{id:'B'}],save:'detail'},cwd);
  assert.ok(result[0].paths.includes('$.structuredContent.title'));
  const saved = JSON.parse(await readFile(join(cwd,'observations/previews/detail.json')));
  assert.equal(saved.value.runs[1].value.structuredContent.title,'article-B');
  assert.equal((await kit({op:'resolve',ref:'inventory@item=C'},cwd)).value.data.title,'article-C');
  const diff = await kit({op:'contrast',node:'detail'},cwd);
  assert.deepEqual(diff.pairs,[{cases:[0,1],parameter:'id',sameOutput:false}]);
  assert.deepEqual(diff.asserted,['structuredContent.title']);
  await assert.rejects(kit({op:'observe',node:{kind:'object',type:'item'},cases:[{ref:'inventory@item?id=1'}]},cwd),/inventory@item=/);
  const lint = await kit({op:'lint'},cwd);
  assert.deepEqual(lint.issues, []);
  assert.deepEqual(lint.unknown, []);
  assert.equal(lint.status, process.env.ASG_GATEWAY_ROOT ? 'passed' : 'blocked');
});

test('观测临时配置与交付对照：只记录键名，区分启动器变量与实验覆盖', async t => {
  const {cwd} = await fixture(t);
  await kit({op:'build'},cwd);
  await kit({op:'observe',node:{id:'temp',type:'item',kind:'object'},tool:'lookup',source:'lookup',
    transport:{type:'stdio',runtime:'upstream',env:{PROBE_ONLY:'temporary-value'}},
    cases:['1','2'].map(id=>({ref:`inventory@item=${id}`,args:{id}})),
    markers:[{from:'structuredContent.title',to:'data.title'}]},cwd);
  const raw=await readFile(join(cwd,'observations/temp.trace.json'),'utf8');
  assert.ok(!raw.includes('temporary-value'));
  const {session}=JSON.parse(raw);
  const transport={type:'stdio',runtime:'upstream'};
  assert.deepEqual(bindingDiff(session,transport),{extra:['PROBE_ONLY']});
  assert.equal(bindingDiff(session,{...transport,env:{PROBE_ONLY:'env:PROBE_ONLY'}}),undefined);
  assert.deepEqual(bindingDiff(session,{type:'http'}),{observed:'stdio',declared:'http'});
});

test('只写完部署文件就能构建和列工具，绑定变化可单独复查，不再执行构建', async t => {
  const {cwd,put} = await fixture(t);
  await rm(join(cwd,'adapter'),{recursive:true});
  await rm(join(cwd,'business.dag.json'));
  const built=await kit({op:'build'},cwd);
  assert.equal(built.status,'passed');
  assert.deepEqual(built.tools.map(t=>t.name),['lookup']);
  await rm(join(cwd,'demo.mjs'));
  await mkdir(join(cwd,'adapter'));
  const sources=Object.fromEntries(['one','two','three'].map(key=>[key,{type:'mcp',adapter_only:true,tool:key,
    transport:{type:'stdio',runtime:'upstream',env:key==='three'?{SECRET:'env:ASG_TEST_MISSING_SECRET'}:{}}}]));
  await put('adapter/gateway.yaml',{search:{sources},extensions:{inventory:{mcp_sources:Object.keys(sources)}}});
  const result=await kit({op:'runtime'},cwd);
  assert.equal(result.status,'failed');
  assert.deepEqual(result.tools.map(t=>t.name),['lookup']);
  assert.deepEqual(result.issues.map(i=>i.path),['search.sources.one.tool','search.sources.two.tool']);
  assert.deepEqual(result.unknown,['three']);
  await rm(join(cwd,'runtime/app.mjs'));
  const missing=await kit({op:'runtime'},cwd);
  assert.equal(missing.issues[0].code,'RUNTIME_INVALID');
});

test('构建独立分支都报告失败，只跳过依赖失败节点的步骤；远端不启动运行时', async t => {
  const {cwd,put,bind}=await fixture(t);
  await put('dependency.dag.json',{nodes:[
    {id:'first',kind:'build',dependsOn:[],steps:[{op:'assets',from:'not-here'}]},
    {id:'second',kind:'build',dependsOn:[],steps:[{op:'node',entry:'missing.mjs'}]},
    {id:'service',kind:'local',dependsOn:['first','second'],steps:[{op:'assemble',kind:'node',entry:'app.mjs'}]},
  ]});
  const built=await kit({op:'build'},cwd);
  assert.deepEqual(built.issues.map(i=>i.path),['nodes[0].steps[0]','nodes[1].steps[0]']);
  assert.deepEqual(built.blocked,[{check:'service',missing:['first','second']}]);
  await bind(true);
  const remote=await kit({op:'build'},cwd);
  assert.equal(remote.fullyRemote,true);
  assert.deepEqual(remote.inspections,[]);
  assert.deepEqual(remote.tools,[]);
});

test('真实启动失败在生成期返回，静态检查不会启动运行时', async t => {
  const {cwd,put}=await fixture(t);
  await put('demo.mjs','process.exit(9);');
  const report = await kit({op:'build'},cwd);
  assert.equal(report.status,'failed');
  assert.equal(report.issues[0].code,'RUNTIME_START_FAILED');
  const lint = await kit({op:'lint'},cwd);
  assert.deepEqual(lint.issues,[]);
});

test('单变量对照扫描全部样本对，不把多个参数同时变化当成独立证据', () => {
  const runs = [{id:1,lang:'zh',page:1},{id:2,lang:'en',page:1},{id:2,lang:'en',page:2}]
    .map(args=>({args,value:{isError:false,content:[{text:'服务暂不可用'}]}}));
  const diff = contrast({runs,markers:[],session:{server:{name:'示例'}}});
  assert.deepEqual(diff.coupled,['id','lang']);
  assert.deepEqual(diff.pairs,[{cases:[1,2],parameter:'page',sameOutput:true}]);
  assert.equal(diff.identical,true);
});

test('集合成员独立冷读：识别可打开但指向关联对象的地址，缺少身份或样本不算成功', async t => {
  const {cwd,put} = await fixture(t);
  await kit({op:'build'},cwd);
  await put('adapter/asg-extension.json',{objects:[{type:'list'},{type:'item'},{type:'supplier'}]});
  await put('adapter/index.mjs', `let used = false;
    export async function resolve(address, options, ctx) {
      if (used) throw Error('复用了上次会话');
      used = true;
      if (address.startsWith('list=')) return {type:'list',data:{items:[
        {title:'article-1',ref:'inventory@item=1'},
        {title:'article-2',ref:'inventory@supplier=2'},
        {title:'article-3',ref:'inventory@item=1'}
      ]}};
      if (address.startsWith('supplier=')) return {type:'supplier',data:{name:'供应商'}};
      const result=await ctx.mcp.call('lookup',{id:address.slice(5)});
      return {type:'item',data:result.structuredContent};
    }`);
  const input={op:'roundtrip',ref:'inventory@list=all',identity:['title'],limit:3};
  const report=await kit(input,cwd);
  assert.equal(report.status,'failed');
  assert.deepEqual(report.checks.map(c=>c.status),['passed','failed','failed']);
  assert.deepEqual(report.checks[1].mismatches,['title']);
  assert.equal((await kit({...input,identity:['absent']},cwd)).status,'unknown');
  assert.equal((await kit({...input,path:'other'},cwd)).status,'unknown');
});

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
  const lint = await kit({op:'lint'},cwd);
  const report = await check(cwd,{smoke:true,rebuild:true,strict:true});
  assert.deepEqual(report.preflight,lint);
    assert.equal(report.strict,true);
    assert.deepEqual(report.gateway.capabilities.find(c=>c.tool==='search').capability.aliases,['商品查询']);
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
    // 未声明对象别名的旧包仍可走兼容入口。
    const manifest = JSON.parse(await readFile(join(cwd,'adapter/asg-extension.json')));
    delete manifest.objects[0].aliases;
    await writeFile(join(cwd,'adapter/asg-extension.json'), JSON.stringify(manifest));
    const remote = await check(cwd,{rebuild:true});
    assert.equal(remote.runtime,undefined);
    assert.equal(remote.gateway.ack.loaded,true);
    assert.ok(!JSON.parse(await readFile(join(cwd,'delivery/delivery.json'))).runtime);
  });
