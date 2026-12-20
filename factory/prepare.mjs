import {tasks, validId, saveJson, save, read,json} from './files.mjs';

async function github(repo, path) {
  const headers={Authorization:`Bearer ${process.env.GITHUB_TOKEN}`};
  const r=await fetch(`https://api.github.com/repos/${repo}/${path}`,{headers,signal:AbortSignal.timeout(18000)});
  if(!r.ok) throw Error(`GitHub ${r.status}`);
  return r.json();
}

async function snippet(task,path,size){
  const url=`https://raw.githubusercontent.com/${task.repo}/${task.revision}/${path}`;
  const r=await fetch(url,{signal:AbortSignal.timeout(12000)});
  if(!r.ok) return '';
  const text=await r.text();
  return `\n--- ${path} ---\n${text.slice(0,size)}`;
}

function files(tree) {
  const paths=tree.filter(x=>x.type==='blob' && x.size<300000).map(x=>x.path);
  return paths.filter(p=>/^(?:src\/)?(?:readme(?:\.\w+)?\.md|package\.json|pyproject.toml|requirements.txt|(?:mcp_server|server|tools|index|main|types)\.(?:ts|py|js|go|rs))$/i.test(p))
    .sort((a,b)=>priority(a)-priority(b)).slice(0,7);
}
function priority(p){
  if(/readme/i.test(p)) return 0;
  if(/package|requirements|pyproject/.test(p)) return 1;
  if(/tools/.test(p)) return 2;
  return 3;
}

async function source(task){
  if(!/^[\w.-]+\/[\w.-]+$/.test(task.repo)) return '';
  if(!/^[a-f\d]{40}$/.test(task.revision)) task.revision=(await github(task.repo,'commits/HEAD')).sha;
  const {tree}=await github(task.repo,`git/trees/${task.revision}?recursive=1`);
  const dir=task.server?.repository?.subfolder;
  const nested=dir?tree.filter(x=>x.path.startsWith(`${dir}/`)).map(x=>({...x,path:x.path.slice(dir.length+1)})):[];
  const paths=files(nested).map(p=>`${dir}/${p}`).concat(files(tree)).slice(0,7);
  const chunks=await Promise.all(paths.map(p=>snippet(task,p,priority(p)===1?1700:6000).catch(()=>'')));
  return chunks.join('').slice(0,22000);
}

const task=tasks().find(t=>t.adapterId===process.argv[2]);
if(!task || !validId(task.adapterId)) throw Error('非本批次任务');
const vocab=json('vocabulary/objects.json');
const hints=task.objects.map(key=>[key,vocab[key]?.name]).slice(0,12);
const material=await source(task).catch(e=>{console.log(e.message);return '';});
saveJson('.inputs/task.json',task);
save('.inputs/prompt.txt',[
  read('prompts/adapt.md'),read('prompts/asg-contract.md'),
  '以下为任务及上游证据。只实现能查证的能力，不要假设可用凭据。',
  JSON.stringify(hints),JSON.stringify(task).slice(0,6000),material
].join('\n'));
