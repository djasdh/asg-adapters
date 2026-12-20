import {appendFileSync} from 'node:fs';

export function available(usage){
  return ['rolling','weekly','monthly'].every(name=>usage?.[name]?.status==='ok' && usage[name].percent<100);
}

async function main(){
  const r=await fetch('https://opencode.ai/inference/go/v1/usage',{
    headers:{Authorization:`Bearer ${process.env.OPENCODE_API_KEY}`,'User-Agent':'asg-adapters/0.1'},signal:AbortSignal.timeout(15000)
  });
  if(!r.ok) throw Error(`Go 额度检查失败 HTTP ${r.status}`);
  const {usage}=await r.json();
  appendFileSync(process.env.GITHUB_OUTPUT,`available=${available(usage)}\n`);
}
if(import.meta.main) await main();
