import {complete,model} from './model.mjs';
import {read,save,saveJson,json} from './files.mjs';
import {startAt} from './dispatch.mjs';

export const allowed=['asg-extension.json','index.mjs','gateway.yaml','README.md'];
export function splitFiles(text){
  const files={};
  const parts=text.replaceAll('\r','').split(/^@@\s*([^\n]+)$/m);
  for(let i=1;i<parts.length;i+=2){
    const key=parts[i].trim();
    if(allowed.includes(key)) files[key]=parts[i+1].trim().replace(/^```\w*\n([\s\S]*)\n```$/,'$1').trim()+'\n';
  }
  return files;
}

function generate(){
  if(Date.now()<startAt) throw Error('尚未到首批生成时间');
  const task=json('.inputs/task.json');
  const start=Date.now();
  const {text,reason,usage}=complete(read('.inputs/prompt.txt'));
  const files=splitFiles(text??'');
  if(Object.values(files).some(v=>v.includes(process.env.OPENCODE_API_KEY))) throw Error('输出包含凭据');
  for(const [name,content] of Object.entries(files)) save(`.out/${name}`,content);
  const info={adapterId:task.adapterId,revision:task.revision,model,variant:'low',usage,reason,elapsedMs:Date.now()-start};
  saveJson('.out/generation.json',info);
  console.log(JSON.stringify(info),Object.keys(files));
  if(!files['gateway.yaml']) process.exitCode=1;
}
if(import.meta.main) generate();
