import {batch,rows,saveRows,tasks} from './files.mjs';

const changed=(before,after)=>before && after && before!==after;
function reasonFor(task,current){
  if(!current) return undefined;
  if(['deleted','deprecated'].includes(current.status)) return current.status;
  if(changed(task.revision,current.version)) return 'version';
  if(changed(task.url,current.url)) return 'endpoint';
}

export function changes(selected,progress,candidates){
  const current=new Map(candidates.map(c=>[c.id,c]));
  const ready=new Set(progress.filter(p=>p.state==='generated').map(p=>p.adapterId));
  const out=[];
  for(const task of selected){
    if(!ready.has(task.adapterId)) continue;
    const c=current.get(task.id);
    const reason=reasonFor(task,c);
    if(reason) out.push({adapterId:task.adapterId,reason,observed:c.version});
  }
  return out;
}

async function head(task){
  const r=await fetch(`https://api.github.com/repos/${task.repo}/commits/HEAD`,{
    headers:{Authorization:`Bearer ${process.env.GITHUB_TOKEN}`},signal:AbortSignal.timeout(12000)
  });
  if(!r.ok) return null;
  return (await r.json()).sha;
}

async function refresh(selected,progress,changed){
  const revisions=new Map(progress.filter(p=>p.state==='generated').map(p=>[p.adapterId,p.revision]));
  const repos=selected.filter(t=>t.repo && revisions.has(t.adapterId));
  const offset=Math.floor(Date.now()/86400000)*40%Math.max(1,repos.length);
  const updates=new Map(rows('.state/revisions.jsonl').map(x=>[x.adapterId,x]));
  for(const t of repos.slice(offset).concat(repos.slice(0,offset)).slice(0,40)){
    const sha=await head(t).catch(()=>null);
    if(!sha) continue;
    const previous=revisions.get(t.adapterId)??t.revision;
    if(previous===sha) updates.delete(t.adapterId);
    else updates.set(t.adapterId,{adapterId:t.adapterId,reason:'commit',observed:sha});
  }
  saveRows('.state/revisions.jsonl',[...updates.values()]);
  for(const item of changed) updates.set(item.adapterId,item);
  return [...updates.values()];
}

if(import.meta.main){
  const list=tasks();
  const progress=rows(`${batch}/progress.jsonl`);
  const changed=changes(list,progress,rows('.state/candidates.jsonl'));
  const updates=await refresh(list,progress,changed);
  saveRows(`${batch}/changes.jsonl`,updates);
  console.log(`上游变化：${updates.length} 项，原产物保留`);
}
