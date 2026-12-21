import {tasks, validId, saveJson, save, read,json} from './files.mjs';

async function github(repo, path) {
  const headers={Authorization:`Bearer ${process.env.GITHUB_TOKEN}`};
  const r=await fetch(`https://api.github.com/repos/${repo}/${path}`,{headers,signal:AbortSignal.timeout(18000)});
  if(!r.ok) throw Error(`GitHub ${r.status}`);
  return r.json();
}


const SKIP = /(^|\/)(\.git|node_modules|dist|build|out|coverage|vendor|\.next|\.venv|venv|__pycache__|\.github|test|tests|__tests__|fixtures?|__mocks__|examples?|assets?|static|images?|img)(\/|$)/i;
const BADFILE = /(\.lock$|lock\.(json|ya?ml)$|-lock\.(json|ya?ml)$|\.min\.(js|css)$|\.map$|\.(png|jpe?g|gif|svg|webp|ico|pdf|zip|gz|tar|woff2?|ttf|eot|mp[34]|wav|avi|mov|so|dylib|dll|exe|jar|class|wasm|db|sqlite)$)/i;
const TEXT = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs|py|go|rs|java|kt|kts|rb|php|cs|swift|scala|ex|exs|erl|lua|r|jl|sh|bash|zsh|ps1|sql|graphql|gql|proto|toml|ya?ml|json|jsonc|md|mdx|txt|cfg|ini)$/i;
const CAP_PER_FILE = 30000, CAP_TOTAL = 180000;

function rank(p){
  if (/(^|\/)(tools?|server|mcp|routes?|api|handlers?|index|main)\.(ts|tsx|js|mjs|py|go|rs)$/i.test(p) || /(^|\/)(tools?|handlers?|routes?|api)\//i.test(p)) return 0;
  if (/^src\//i.test(p)) return 1;
  if (/readme/i.test(p)) return 2;
  if (/package\.json$|pyproject\.toml$|requirements.*\.txt$/i.test(p)) return 3;
  return 4;
}

function wanted(path){
  return !SKIP.test(path) && !BADFILE.test(path)
    && (TEXT.test(path) || /(^|\/)(readme|license|notice)(\.\w+)?$/i.test(path) || /(^|\/)(dockerfile|makefile)$/i.test(path));
}

function selectFiles(tree, dir){
  const rel=p=>dir && p.startsWith(`${dir}/`)?p.slice(dir.length+1):p;
  const inDir=p=>dir && p.startsWith(`${dir}/`)?1:0;
  return tree.filter(x=>x.type==='blob' && x.size<250000)
    .map(x=>({path:x.path, rel:rel(x.path), size:x.size}))
    .filter(x=>wanted(x.path))
    .sort((a,b)=>inDir(b.path)-inDir(a.path) || rank(a.rel)-rank(b.rel) || a.path.localeCompare(b.path));
}

async function fetchFile(task, path, room){
  const url=`https://raw.githubusercontent.com/${task.repo}/${task.revision}/${encodeURI(path)}`;
  const r=await fetch(url,{signal:AbortSignal.timeout(12000)}).catch(()=>null);
  if(!r || !r.ok) return '';
  return (await r.text()).slice(0, Math.min(CAP_PER_FILE, room));
}

async function repoTree(task){
  if(!/^[\w.-]+\/[\w.-]+$/.test(task.repo)) return null;
  if(!/^[a-f\d]{40}$/.test(task.revision)) task.revision=(await github(task.repo,'commits/HEAD')).sha;
  return (await github(task.repo,`git/trees/${task.revision}?recursive=1`)).tree;
}

async function source(task){
  const tree=await repoTree(task);
  if(!tree) return '';
  const picked=selectFiles(tree, task.server?.repository?.subfolder);
  const listed=`\n--- tree (${picked.length} text files) ---\n${picked.slice(0,300).map(x=>x.path).join('\n')}\n`;
  const chunks=[listed];
  let total=0;
  for(const f of picked){
    if(total>=CAP_TOTAL) break;
    const text=await fetchFile(task, f.path, CAP_TOTAL-total);
    if(!text) continue;
    chunks.push(`\n--- ${f.path} ---\n${text}`);
    total+=text.length;
  }
  console.log(`material files=${chunks.length-1} chars=${total}`);
  return chunks.join('');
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
