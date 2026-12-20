import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { saveJson } from './files.mjs';

export const model = 'opencode-go/deepseek-v4.1-flash';

function events(stdout) {
  return stdout.split('\n').filter(line=>line.startsWith('{')).map(line=>JSON.parse(line));
}

function failure(text) {
  if (/429|quota|usage limit|rate.limit|allowance|balance/i.test(text)) return 'quota';
  if (/401|403|api.key|unauthorized|authentication/i.test(text)) return 'model_auth';
  return 'model_error';
}

export function decode(result) {
  const stream = events(result.stdout ?? '');
  const usage = stream.filter(e=>e.type==='step_finish').map(e=>e.part.tokens);
  const text = stream.filter(e=>e.type==='text').map(e=>e.part.text).join('');
  const errors = stream.filter(e=>e.type==='error' || e.type==='retry');
  if (result.status!==0 || !text) return {usage,reason:failure(JSON.stringify(errors)+result.stderr)};
  return {text,usage};
}

export function complete(prompt) {
  if(!process.env.OPENCODE_API_KEY) return {reason:'model_auth'};
  const cwd=mkdtempSync(join(tmpdir(),'asg-go-'));
  const env={HOME:cwd,PATH:process.env.PATH,OPENCODE_API_KEY:process.env.OPENCODE_API_KEY,CI:'true'};
  try {
    saveJson(join(cwd,'opencode.json'),{permissions:[{action:'*',resource:'*',effect:'deny'}]});
    const result=spawnSync('opencode',['run','--standalone','--model',`${model}#low`,'--format','json'],{
      cwd,env,input:prompt,encoding:'utf8',timeout:480000,maxBuffer:8*1024*1024,killSignal:'SIGKILL'
    });
    return decode(result);
  } finally { rmSync(cwd,{recursive:true,force:true,maxRetries:3}); }
}
