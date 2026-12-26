import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { rules } from '../factory/contract.mjs';
import { kit } from '../factory/kit.mjs';
import { check } from '../factory/pipeline.mjs';

const gateway = { skip: !process.env.ASG_GATEWAY_ROOT };
const cli = resolve('factory/kit.mjs');
const source = { type:'mcp', adapter_only:true, tool:'lookup', transport:{type:'http',url:'https://example.org/mcp'} };
const engineId = 'gateway.search:library';
const entry = `export async function resolve(address, options, ctx) {
  const result = await ctx.mcp.call('read',{id:address.slice(5)});
  return {type:'book',data:result.structuredContent};
}
export const engine = {group:'gateway.search', name:'library', id:'${engineId}',
  capabilities:()=>[{category:'other',requiresQuery:true,description:'按作者查询图书目录',aliases:['找书'],examples:['围城']}],
  runtime:{kind:'search', async search(){return {ok:true,latencyMs:1,results:[]}}}};`;
const initial = () => ({
  'task.json': {adapterId:'library',repo:'book/library',revision:'f'.repeat(40)},
  'deployment.json': {fullyRemote:true},
  'dependency.dag.json': {nodes:[{id:'catalog',kind:'remote',dependsOn:[]}]},
  'business.dag.json': {nodes:[
    {id:'find',kind:'search',type:'book',dependsOn:[],sourceId:engineId,query:'围城'},
    {id:'detail',kind:'object',type:'book',dependsOn:['find'],ref:'library@book=1',evidence:['read'],
      inputSources:{id:{kind:'node',node:'find',path:'results.0.ref',description:'图书编号'}}},
  ]},
  'adapter/asg-extension.json': {id:'library',name:'图书馆',version:'1.0.0',api_version:2,services:['mcp'],
    entry:'index.mjs',provides:['search'],search_engines:[{id:engineId}],objects:[{type:'book',description:'按编号读取图书的标题',
      aliases:['图书'],examples:['library@book=1'],ref_syntax:'library@book=<id>',schema:{type:'object'}}]},
  'adapter/gateway.yaml': {search:{sources:{read:structuredClone(source)}},extensions:{library:{mcp_sources:['read']}}},
  'adapter/index.mjs':entry,'adapter/README.md':'# 图书馆',
  'experiments/read.json':{id:'read',node:'detail',op:'resolve',ref:'library@book=1',simulated:true,
    mocks:[{source:'read',args:{id:'1'},result:{structuredContent:{id:'1'}}}],
    expect:{calls:[{source:'read',args:{id:'1'}}],markers:[{path:'data.id',equals:'1'}]}},
});

async function workspace(t) {
  const cwd = await mkdtemp(join(tmpdir(),'asg-preflight-'));
  t.after(() => rm(cwd, {recursive:true,force:true}));
  for (const dir of ['adapter','experiments']) await mkdir(join(cwd,dir));
  const put = async files => {
    for (const [file,value] of Object.entries(files)) {
      await writeFile(join(cwd,file),typeof value === 'string' ? value : JSON.stringify(value));
    }
  };
  return {cwd,put};
}

// 一条规则至少有一个会触发它的反例。新增规则未提供独立反例时，CI 直接失败。
const cases = {
  task: ['INVALID_ADAPTER_ID', f => { f['task.json'].adapterId='web'; }],
  deployment: ['DEPLOYMENT_UNDECIDED', f => { f['deployment.json'].fullyRemote=null; }],
  dependency: ['MISSING_DEPENDENCY', f => { f['dependency.dag.json'].nodes[0].dependsOn=['not-found']; }],
  business: ['INPUT_DEPENDENCY_MISSING', f => { f['business.dag.json'].nodes[1].dependsOn=[]; }],
  manifest: ['METADATA_MISSING', f => { delete f['adapter/asg-extension.json'].objects[0].aliases; }],
  bindings: ['LOCAL_TRANSPORT_INVALID', f => { f['adapter/gateway.yaml'].search.sources.read.transport={type:'stdio',command:'node'}; }],
  coverage: ['SEARCH_SOURCE_MISMATCH', f => { f['business.dag.json'].nodes[0].sourceId='gateway.search:wrong'; }],
  observations: ['OBSERVATION_SOURCE_MISMATCH', f => { f['business.dag.json'].nodes[1].observation={source:'read',tool:'other'}; }],
  gatewayManifest: ['MANIFEST_INVALID', f => { f['adapter/asg-extension.json'].services.push('database'); }],
  gatewaySources: ['SOURCE_SCHEMA_INVALID', f => { f['adapter/gateway.yaml'].search.sources.read.env={}; }],
  entry: ['RESOLVE_MISSING', f => { f['adapter/index.mjs']=entry.replace('export async function resolve','async function resolve'); }],
  gatewayEntry: ['ENGINE_ID_MISMATCH', f => { f['adapter/index.mjs']=entry.replace("name:'library'", "name:'找书'"); }],
  replay: ['MARKER_MISMATCH', f => { f['experiments/read.json'].expect.markers[0].equals='2'; }],
  readme: ['README_EMPTY', f => { f['adapter/README.md']=''; }],
};

test('契约规则清单与独立反例一一对应', () => {
  assert.deepEqual(rules.map(([name])=>name).sort(),Object.keys(cases).sort());
});

test('每个反例均由生产自检和真正的严格验收拒绝，返回相同错误码、路径和阻塞项', gateway, async t => {
  const {cwd,put} = await workspace(t);
  await put(initial());
  const good = await kit({op:'lint'},cwd);
  assert.equal(good.status,'passed',JSON.stringify(good));
  assert.deepEqual(good.ran,rules.map(([key])=>key));
  assert.deepEqual(good.unknown,['find','detail']);
  assert.deepEqual(await check(cwd,{strict:true,preflightOnly:true}),good);
  for (const [name,[code,mutate]] of Object.entries(cases)) {
    const files = initial();
    mutate(files);
    await put(files);
    const lint = await kit({op:'lint'},cwd);
    assert.ok(lint.issues.some(i=>i.code===code),`${name} ${JSON.stringify(lint)}`);
    await assert.rejects(check(cwd,{strict:true,rebuild:true}),error=>{
      assert.deepEqual(error.diagnostics,lint,name);
      return true;
    });
  }
  assert.equal(existsSync(join(cwd,'delivery')),false);
  assert.equal(existsSync(join(cwd,'dist')),false);
});

test('工作区分阶段写入：坏文件只阻塞相关检查，独立字段与图错误一次返回', async t => {
  const {cwd,put} = await workspace(t);
  const files = initial();
  await put({'task.json':files['task.json'],'deployment.json':files['deployment.json']});
  const partial = await kit({op:'lint'},cwd);
  assert.equal(partial.status,'blocked');
  assert.deepEqual(partial.issues,[]);
  assert.ok(partial.blocked.some(x=>x.missing.includes('business.dag.json')));
  const graph = files['business.dag.json'];
  graph.nodes[1].inputSources={ id:{kind:'node',node:'missing'}, title:{kind:'unknown'} };
  await put({'business.dag.json':graph,'adapter/gateway.yaml':'search: [','adapter/asg-extension.json':'{',
    'dependency.dag.json':{nodes:[{id:'bad',kind:'invalid',dependsOn:['b','c'],steps:[{op:'bad'},{op:'assemble',kind:'bad',entry:'../bad'}]}]}});
  const report = await kit({op:'lint'},cwd);
  const codes = report.issues.map(i=>i.code);
  for (const code of ['INVALID_YAML','INVALID_JSON','INVALID_DEPENDENCY_KIND','INPUT_SOURCE_INVALID','INPUT_NODE_MISSING','INPUT_PATH_MISSING']) {
    assert.ok(codes.includes(code),code);
  }
  assert.equal(codes.filter(c=>c==='MISSING_DEPENDENCY').length,2);
  assert.equal(codes.filter(c=>c==='STEP_INVALID').length,3);
  assert.ok(!codes.includes('CYCLE'));
  assert.ok(report.blocked.some(b=>b.check==='replay'));
  assert.equal(existsSync(join(cwd,'runtime')),false);
});

test('独立配置、清单、入口、回放错误一起反馈；修复后重新读取入口，不使用旧诊断', gateway, async t => {
  const {cwd,put} = await workspace(t);
  const files=initial();
  for (const [name,[,mutate]] of Object.entries(cases)) {
    if (['task','entry'].includes(name)) continue;
    mutate(files);
  }
  const config=files['adapter/gateway.yaml'];
  config.search.sources.second={...source,env:{}};
  config.extensions.library.mcp_sources.push('second');
  await put(files);
  const lint=await kit({op:'lint'},cwd);
  assert.equal(lint.status,'failed');
  for (const [key,[code]] of Object.entries(cases)) {
    if (['task','entry'].includes(key)) continue;
    assert.ok(lint.issues.some(i=>i.code===code),`${code}: ${JSON.stringify(lint)}`);
  }
  assert.equal(lint.issues.filter(i=>i.code==='SOURCE_SCHEMA_INVALID').length,2);
  await put(initial());
  assert.equal((await kit({op:'lint'},cwd)).status,'passed');
});

test('入口单独写完就检查搜索身份，无需清单、构建或正式安装', gateway, async t => {
  const {cwd,put}=await workspace(t);
  await put({'task.json':initial()['task.json'],'adapter/index.mjs':entry.replace("name:'library'", "name:'错误的展示名'")});
  const {issues,blocked}=await kit({op:'lint'},cwd);
  assert.deepEqual(issues.map(i=>i.code),['ENGINE_ID_MISMATCH']);
  assert.ok(blocked.some(b=>b.check==='manifest'));
  assert.ok(!existsSync(join(cwd,'delivery')));
});

test('识别未导出 resolve、错误的搜索身份和多处独立输出引用，不在首个错误处停止', gateway, async t => {
  const {cwd,put}=await workspace(t);
  const files=initial();
  files['adapter/index.mjs']=entry.replace('export async function resolve','async function resolve').replace("name:'library'", "name:'错误名'");
  await put(files);
  const before=await kit({op:'lint'},cwd);
  assert.deepEqual(before.issues.map(x=>x.code),['RESOLVE_MISSING','ENGINE_ID_MISMATCH']);
  await put({'adapter/index.mjs':entry.replace('data:result.structuredContent',
    `data:{...result.structuredContent,items:[{ref:'library@unknown=1'},{ref:'else@book=1'}]},links:{BadKey:{ref:''}}`)});
  const {issues}=await kit({op:'lint'},cwd);
  assert.deepEqual(issues.map(i=>i.path),['links.BadKey','links.BadKey.ref','data.items[0].ref','data.items[1].ref']);
});

test('CLI 大量诊断可完整解析，落盘结果一致；预检不运行构建步骤', async t => {
  const {cwd,put} = await workspace(t);
  const inputSources=Object.fromEntries(Array.from({length:80},(_,i)=>[`key_${i}`,{kind:'user'}]));
  await put({'task.json':{adapterId:'library'},'deployment.json':{fullyRemote:false},
    'dependency.dag.json':{nodes:[{id:'app',kind:'local',dependsOn:[],steps:[{op:'custom',command:'touch unexpected'}]}]},
    'business.dag.json':{nodes:[{id:'one',type:'item',kind:'object',ref:'library@item=42',dependsOn:[],inputSources}]}});
  const run=spawnSync(process.execPath,[cli,'{"op":"lint"}'],{cwd,encoding:'utf8'});
  assert.equal(run.status,1);
  const report=JSON.parse(run.stdout);
  assert.deepEqual(report,JSON.parse(await readFile(join(cwd,'lint.report.json'))));
  assert.equal(report.issues.filter(i=>i.code==='INPUT_SOURCE_INVALID').length,80);
  assert.ok(report.issues.some(i=>i.path.includes('key_79')));
  assert.ok(!existsSync(join(cwd,'unexpected')));
});

test('双通道同值：用独立对照定位真实来源，生产自检、严格验收和 CLI 保留同一份字段差异', gateway, async t => {
  const {cwd,put}=await workspace(t);
  const files=initial(), exp=files['experiments/read.json'];
  const data={title:'围城',chapters:[{name:'序',page:1},{name:'序',page:2}]};
  const text=JSON.stringify(data);
  exp.mocks[0].result={content:[{type:'text',text}],structuredContent:{result:text}};
  exp.observed={markers:[{from:'content.0.text.$json',to:'data'}]};
  exp.expect.markers=[{path:'data',equals:data}];
  files['adapter/index.mjs']=entry.replace('data:result.structuredContent','data:JSON.parse(result.structuredContent.result)');
  await put(files);
  const lint=await kit({op:'lint'},cwd);
  assert.equal(lint.issues.length,5);
  assert.ok(lint.issues.every(i=>i.code==='PERTURBATION_SOURCE_MISMATCH' && i.phase==='perturbation' && i.baseline==='passed'));
  const title=lint.issues.find(i=>i.output==='data.title');
  assert.equal(title.original,'围城');
  assert.equal(title.actual,'围城');
  assert.equal(title.injected,title.expected);
  assert.notEqual(title.injected,title.original);
  assert.equal(title.declaredSource,'content.0.text.$json.title');
  assert.equal(title.detectedSource,'structuredContent.result.$json.title');
  assert.equal(lint.issues.find(i=>i.path==='data.chapters.1.name').detectedSource,'structuredContent.result.$json.chapters.1.name');
  assert.deepEqual(lint.sourceHints,[{from:'content.0.text.$json',candidate:'structuredContent.result.$json',nodes:['detail'],count:5}]);
  assert.equal(lint.replay.perturbations,5);
  assert.ok(lint.replay.sourceProbes >= 5);
  await assert.rejects(check(cwd,{strict:true}), e=>{assert.deepEqual(e.diagnostics,lint);return true});
  const run=spawnSync(process.execPath,[cli,'{"op":"lint"}'],{cwd,encoding:'utf8'});
  assert.equal(run.status,1);
  assert.deepEqual(JSON.parse(run.stdout),lint);
  const events=await readFile(join(cwd,'kit.jsonl'),'utf8');
  assert.equal(JSON.parse(events).checks.codes.PERTURBATION_SOURCE_MISMATCH,5);
  assert.doesNotMatch(events,/围城|chapters|序/);
  assert.deepEqual(JSON.parse(await readFile(join(cwd,'experiments/read.json'),'utf8')),exp);
  await put({'adapter/index.mjs':entry.replace('data:result.structuredContent','data:JSON.parse(result.content[0].text)')});
  const fixed=await kit({op:'lint'},cwd);
  assert.equal(fixed.status,'passed');
  assert.equal(fixed.replay.perturbations,5);
  assert.equal(fixed.replay.sourceProbes,0);
  assert.ok(fixed.unknown.includes('detail'),'模拟数据不能变成真实观测');
});
