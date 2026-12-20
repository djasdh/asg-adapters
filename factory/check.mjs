import {existsSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {resolve} from 'node:path';
import {parse,stringify} from 'yaml';
import {json,read,validId,save} from './files.mjs';

export function assemble(config){
  if(!config?.sources || config.search) return config;
  const {sources,...other}=config;
  return {search:{sources},...other};
}

export function check(dir,id){
  if(!validId(id)) throw Error('非法适配器名称');
  const config=parse(read(`${dir}/gateway.yaml`));
  if(!Object.keys(config?.search?.sources??{}).length) throw Error('缺少来源');
  if(!existsSync(`${dir}/asg-extension.json`)) return checkConfigured(config);
  checkEntry(dir,id);
}
function checkEntry(dir,id){
  const m=json(`${dir}/asg-extension.json`);
  if(m.id!==id || m.api_version!==2 || m.entry!=='index.mjs') throw Error('manifest 身份或入口不符');
  const result=spawnSync(process.execPath,['--check',resolve(dir,m.entry)]);
  if(result.status!==0) throw Error('入口语法错误');
}
function checkConfigured(config){
  const sources=Object.values(config.search.sources);
  if(sources.some(s=>s.adapter_only||!s.output?.items||!s.input?.query)) throw Error('纯配置来源映射不完整');
}
if(import.meta.main){
  const file=`${process.argv[2]}/gateway.yaml`;
  const config=parse(read(file));
  const output=assemble(config);
  if(output!==config) save(file,stringify(output));
  check(process.argv[2],process.argv[3]);
}
