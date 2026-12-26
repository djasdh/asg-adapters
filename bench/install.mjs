// 本地离线交付验证：各包在独立临时根安装，抽测时也可明确指定一个共享根。
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { install } from '../factory/install.mjs';

const { positionals, values } = parseArgs({ allowPositionals: true, options: {
  root: { type:'string' }, jobs: { type:'string', default:'4' }, out: { type:'string' },
} });
const gateway = process.env.ASG_GATEWAY_ROOT;
const jobs = Number(values.jobs);
if (!gateway || !positionals.length || !values.out || !Number.isSafeInteger(jobs) || jobs < 1) {
  throw Error('设置 ASG_GATEWAY_ROOT，使用 node bench/install.mjs <一个或多个批次目录> --out <报告> [--jobs 4] [--root <全新共享根>]');
}
const read = async file => JSON.parse(await readFile(file, 'utf8'));
const bundles = new Map();
for (const dir of positionals) {
  for (const id of (await readdir(dir)).sort()) {
    if (!/^[a-z0-9][a-z0-9._-]{1,62}[a-z0-9]$/.test(id) || /\.previous-\d+$/.test(id)) continue;
    const bundle = resolve(dir, id, 'delivery');
    const info = await read(join(bundle,'delivery.json')).catch(e => {
      if (!['ENOENT','ENOTDIR'].includes(e.code)) throw e;
    });
    if (!info) continue;
    if (id !== info.id) throw Error(`${id} 的交付身份不符`);
    bundles.set(id, bundle);
  }
}
if (!bundles.size) throw Error('没有找到交付目录');
const root = values.root && resolve(values.root);
const work = resolve(values.out) + '.tmp';
await mkdir(dirname(work), { recursive:true });
// 只向新目录写入测试配置；不覆盖已有网关配置。
await mkdir(root ?? work, { mode:0o700 });
const results = [];
try {
  const queue = [...bundles];
  async function worker() {
    while (queue.length) {
      const [id, bundle] = queue.shift();
      const temp = root ?? await mkdtemp(join(work,'verify-'));
      try {
        const {ack, capabilities} = await install(bundle, temp, resolve(gateway), {testRoot:true});
        const manifest = await read(join(bundle,'asg-extension.json'));
        for (const {tool,sourceId,capability:cap} of capabilities) {
          const expected = tool === 'object' ? manifest.objects.find(o=>o.type===cap.type) :
            manifest.search_engines?.find(e=>e.id===sourceId)?.discovery;
          if (expected?.aliases?.length && (!cap.aliases?.length || !expected.aliases.slice(0,10).every(a=>cap.aliases.includes(a)))) {
            throw Error(`正式网关未发现预期别名：${cap.type ?? sourceId}`);
          }
        }
        results.push({id, loaded:ack.loaded, available:ack.availability ?? ack.available, capabilities:capabilities.length,
          withAliases:capabilities.filter(c => c.capability.aliases?.length).length});
      } catch (error) {
        results.push({id, loaded:false, reason:error.message.split('\n')[0].replaceAll(/\/[^\s]+/g, '[路径]').slice(0,160)});
      } finally {
        if (!root) await rm(temp,{force:true,recursive:true});
      }
    }
  }
  // 共享根需要串行写入 repositories.yaml。
  await Promise.all(Array.from({length:root ? 1 : Math.min(jobs,queue.length)},worker));
} finally {
  if (!root) await rm(work,{force:true,recursive:true});
}
const summary = { total:results.length, loaded:results.filter(r=>r.loaded).length,
  capabilities:results.reduce((n,r)=>n+(r.capabilities??0),0), withAliases:results.reduce((n,r)=>n+(r.withAliases??0),0) };
await writeFile(values.out, JSON.stringify({summary,results:results.sort((a,b)=>a.id.localeCompare(b.id))},null,2)+'\n');
console.log(summary);
if (summary.loaded !== summary.total) process.exitCode = 1;
