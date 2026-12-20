import {batch,rows,tasks,validId} from './files.mjs';
export const startAt=Date.parse('2026-12-21T08:10:00+08:00');
export function generationReady(now,list){
  return now>=startAt && list.length===1000 && new Set(list.map(t=>t.adapterId)).size===1000;
}

export function plan(selection,progress,size){
  const done=new Set(progress.filter(x=>x.state!=='paused').map(x=>x.adapterId));
  const groups=new Map();
  for(const {domain,adapterId} of selection){
    if(done.has(adapterId)||!validId(adapterId)) continue;
    done.add(adapterId);
    if(!groups.has(domain)) groups.set(domain,[]);
    groups.get(domain).push(adapterId);
  }
  const queue=[];
  for(const group of groups.values()) group.forEach((id,i)=>(queue[i]??=[]).push(id));
  return queue.flat().slice(0,Math.min(100,size));
}

export function resultOf(generation,valid,verification){
  const paused=['quota','model_auth'].includes(generation.reason);
  if(paused) return {state:'paused',reason:generation.reason};
  if(!valid) return {state:'failed',reason:generation.reason??'invalid_output'};
  return {state:'generated',verification:verification?.status??'untested'};
}

if(import.meta.main){
  const list=tasks();
  const progress=rows(`${batch}/progress.jsonl`);
  const size=Number(process.argv[2]||10);
  if(!Number.isInteger(size)||size<1||size>100) throw Error('数量必须在 1 到 100');
  const target=process.env.VERIFY_ONLY;
  if(target && (!validId(target)||!list.some(t=>t.adapterId===target))) throw Error('未找到目标');
  const ready=generationReady(Date.now(),list);
  const ids=target?[target]:plan(ready?list:[],progress,size);
  if(!ready && !target) console.error('未到北京时间 2026-12-21 08:10 或名单未满 1000，暂不派发');
  console.log(`ids=${JSON.stringify(ids)}`);
}
