// 用 QQ 音乐的既有样本比较字段映射和整对象映射；只在临时目录重建断言。
import assert from 'node:assert/strict';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { kit } from '../factory/kit.mjs';
import { check } from '../factory/pipeline.mjs';

const work = resolve(process.argv[2] ?? '.runs/006-rewrite');
const id = 'wangkezun-qq-music';
const source = join(work,id);
const read = async file => JSON.parse(await readFile(file,'utf8'));
if (!process.env.ASG_GATEWAY_ROOT) throw Error('需要 ASG_GATEWAY_ROOT 指向已编译的网关');
const events = (await readFile(join(work,'checks.jsonl'),'utf8')).trim().split('\n').map(line=>JSON.parse(line));
const original = events.filter(x=>x.id===id && x.op==='lint').sort((a,b)=>a.at-b.at)[1];
assert.equal(original.issues.length,46);
assert.ok(original.issues.every(x=>x.code==='MARKER_MISMATCH' && /^experiments\/[\w-]+\.json$/.test(x.file)));
const files = Object.groupBy(original.issues,x=>x.file);
assert.equal(Object.keys(files).length,17);

// 早期中间版本没有保留；从诊断中的输出路径、最终样本及适配器的数组映射重建单字段对照。
function fields(exp, paths, data, from) {
  const rows = paths.map(({path})=>{
    assert.ok(path.startsWith('data.'));
    const rel = path.slice(5).replace(/^items\./,exp.node==='playback_batch'?'urls.':'songs.');
    const expected = rel.split('.').reduce((v,k)=>v[k],data);
    assert.notEqual(expected,undefined);
    return {path,rel,expected};
  });
  exp.observed.markers = rows.map(({rel,path})=>({from:`${from}.$json.${rel}`,to:path}));
  exp.expect.markers = rows.map(({path,expected})=>({path,equals:expected}));
}

const results = [];
const tmp = await mkdtemp(join(tmpdir(),'asg-perturb-'));
try {
  for (const f of ['adapter','experiments','business.dag.json','dependency.dag.json','deployment.json','task.json','observations']) {
    await cp(join(source,f),join(tmp,f),{recursive:true});
  }
  for (const field of [true,false]) {
    for (const from of ['content.0.text','structuredContent.result']) {
      for (const [file,paths] of Object.entries(files)) {
        const exp = await read(join(source,file));
        const response = exp.mocks[0].result;
        const data = JSON.parse(response.content[0].text);
        assert.deepEqual(data,JSON.parse(response.structuredContent.result));
        if (field) fields(exp,paths,data,from);
        else exp.observed.markers[0].from = `${from}.$json`;
        await writeFile(join(tmp,file),JSON.stringify(exp));
      }
      const lint = await kit({op:'lint'},tmp);
      assert.deepEqual(lint,await check(tmp,{strict:true,preflightOnly:true}));
      const count = field ? 46 : 257;
      const detected = lint.issues.filter(i=>i.code==='PERTURBATION_SOURCE_MISMATCH' && i.phase==='perturbation' &&
        i.detectedSource===i.declaredSource.replace(/^content\.0\.text/,'structuredContent.result')).length;
      const wrongSource = from==='content.0.text';
      assert.equal(lint.status,wrongSource?'failed':'passed');
      assert.equal(lint.replay.baselines,17);
      assert.equal(lint.replay.perturbations,count);
      assert.equal(detected,wrongSource?count:0);
      assert.equal(lint.issues.length,detected);
      if (!wrongSource) assert.ok(lint.unknown.includes('song'),'副本中改写的映射不能算新的真实观测');
      results.push({field,from,status:lint.status,...lint.replay,detected,example:lint.issues.find(i=>i.output==='data.name')});
    }
  }
} finally {
  await rm(tmp,{recursive:true,force:true});
}
console.log(JSON.stringify(results,null,2));
