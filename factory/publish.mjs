import {existsSync,appendFileSync} from 'node:fs';
import {allowed} from './generate.mjs';
import {batch,read,json,rows,save,saveRows,saveJson,tasks} from './files.mjs';
import {plan,resultOf} from './dispatch.mjs';
import {check} from './check.mjs';

function optional(file){
  try {return json(file);} catch {return undefined;}
}
function accepted(dir,id){
  try {check(dir,id);return true;} catch {return false;}
}
function collect(task,dir){
  const id=task.adapterId;
  const gen=optional(`${dir}/generation.json`)??{reason:'missing_artifact'};
  const verification=optional(`${dir}/verification.json`);
  const valid=gen.adapterId===id && accepted(dir,id);
  const result=resultOf(gen,valid,verification);
  if(result.state==='generated'){
    for(const file of [...allowed,'verification.json','generation.json']){
      const src=`${dir}/${file}`;
      if(existsSync(src)) save(`adapters/${id}/${file}`,read(src));
    }
  }
  return {adapterId:id,...result,revision:gen.revision,usage:gen.usage,elapsedMs:gen.elapsedMs};
}

function indexEntry(task,status){
  const {adapterId,platforms,domain,repo,url}=task;
  const manifest=optional(`adapters/${adapterId}/asg-extension.json`);
  const objects=manifest?.objects?.map(o=>o.type)??[];
  return {adapterId,platforms,domain,repo,url,objects,status:status.verification};
}
function catalog(list,progress){
  const ready=new Map(progress.filter(x=>x.state==='generated').map(x=>[x.adapterId,x]));
  const entries=list.filter(t=>ready.has(t.adapterId)).map(t=>indexEntry(t,ready.get(t.adapterId)));
  saveJson('catalog/index.json',entries);
  const lines=entries.map(e=>`- [${e.adapterId}](../adapters/${e.adapterId}/) · ${e.domain} · ${e.status} · ${e.objects.join('、')}`);
  save('catalog/README.md',`# 已生成 ${entries.length} 个适配器\n\n${lines.join('\n')}\n`);
}
function summarize(progress,list,updates){
  const states=Object.entries(Object.groupBy(progress,x=>x.state)).map(([label,group])=>`${label}：${group.length}`);
  const remaining=plan(list,progress,1).length;
  const blocked=updates.some(r=>r.state==='paused') || !updates.some(r=>r.state==='generated');
  const summary=`首批 ${list.length} 个来源；本轮 ${updates.length} 项；${states.join('，')}。`;
  save(`${batch}/report.md`,`# 首批进度\n\n${summary}\n`);
  console.log(summary);
  if(process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY,summary+'\n');
  if(process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT,`more=${!!remaining&&!blocked}\n`);
}
const list=tasks();
const progress=new Map(rows(`${batch}/progress.jsonl`).map(x=>[x.adapterId,x]));
const updates=[];
// download-artifact 在本轮只收到一个产物时，直接解压到目标目录。
const single=optional('.out/generation.json')?.adapterId??optional('.out/verification.json')?.adapterId;
for(const id of JSON.parse(process.env.TASKS??'[]')){
  const task=list.find(t=>t.adapterId===id);
  const dir=single===id?'.out':`.out/${id}`;
  if(task && process.env.VERIFY_ONLY===id){
    const report=json(`${dir}/verification.json`);
    if(report.adapterId!==id) throw Error('验收报告与本轮目标不匹配');
    saveJson(`adapters/${id}/verification.json`,report);
    const result={...progress.get(id),adapterId:id,state:'generated',verification:report.status};
    progress.set(id,result);
    updates.push(result);
    continue;
  }
  if(!task||!plan([task],[...progress.values()],1).length) continue;
  const result=collect(task,dir);
  progress.set(id,result);
  updates.push(result);
}
const all=[...progress.values()];
saveRows(`${batch}/progress.jsonl`,all);
catalog(list,all);
summarize(all,list,updates);
