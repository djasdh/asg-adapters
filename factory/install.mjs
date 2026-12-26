// 随交付包分发。把可迁移的 runtime 引用在目标机器上转换成 ASG V1 的具体启动命令。
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const read = file => JSON.parse(readFileSync(file, 'utf8'));
const write = (file, value) => writeFileSync(file, JSON.stringify(value, null, 2) + '\n');
const hash = file => createHash('sha256').update(readFileSync(file)).digest('hex');
const mkdir = path => mkdirSync(path, { recursive: true });

function unpack(bundle, root, runtime) {
  if (runtime.target !== `${process.platform}-${process.arch}`) throw Error(`运行包平台不匹配：${runtime.target}`);
  const archive = join(bundle, runtime.file);
  const directory = join(root, 'data', 'runtimes', runtime.sha256);
  if (hash(archive) !== runtime.sha256) throw Error('运行包摘要不匹配');
  if (!existsSync(directory)) {
    mkdir(dirname(directory));
    const temp = mkdtempSync(`${directory}-`);
    try {
      execFileSync('tar', ['-xzf', archive, '-C', temp]);
      renameSync(temp, directory);
    } finally { rmSync(temp, { recursive: true, force: true }); }
  }
  return directory;
}

export function launch(directory, root, id, python) {
  const { kind, entry, args = [] } = read(join(directory, 'runtime.json'));
  const path = resolve(directory, entry);
  if (!existsSync(path)) throw Error(`运行入口不存在：${entry}`);
  const command = { node: process.execPath, python, executable: path }[kind];
  if (!command) throw Error(`运行时不可用：${kind}`);
  const data = join(root, 'data', 'runtime-data', id);
  mkdir(data);
  return {
    type: 'stdio', command,
    args: kind === 'executable' ? args : [path, ...args],
    env: { ASG_RUNTIME_ROOT: directory, ASG_RUNTIME_DATA: data, ASG_RUNTIME_NODE: process.execPath,
      ASG_RUNTIME_PYTHON: python, ASG_ADAPTER_ID: id },
  };
}

// 预检、探针和正式安装用同一份投影，业务 env 覆盖启动器提供的环境。
export function bindTransport(transport, start) {
  if (!transport?.runtime) return transport;
  if (!start) throw Error('缺少运行包');
  return { ...start, env: { ...start.env, ...transport.env } };
}

export function materialize(bundle, root, python) {
  const { id, runtime, sources, draft } = read(join(bundle, 'delivery.json'));
  const repo = join(root, 'data', 'adapter-repositories', id);
  const dest = join(repo, 'adapters', id);
  mkdir(dest);
  mkdir(join(repo, 'catalog'));
  const start = runtime && launch(unpack(bundle, root, runtime), root, id, python);
  const commands = new Set(), credentials = new Set();
  for (const source of Object.values(sources)) {
    source.transport = bindTransport(source.transport, start);
    const { command, env, headers } = source.transport;
    if (command) commands.add(command);
    for (const value of Object.values(env ?? headers ?? {})) {
      if (value.startsWith('env:')) credentials.add(value.slice(4));
    }
  }
  for (const file of ['index.mjs', 'asg-extension.json']) copyFileSync(join(bundle, file), join(dest, file));
  // JSON 是 YAML 的子集，交付包只需 Node 和系统 tar。
  write(join(dest, 'gateway.yaml'), { search: { sources }, extensions: { [id]: { mcp_sources: Object.keys(sources) } } });
  const files = Object.fromEntries(['index.mjs', 'asg-extension.json', 'gateway.yaml'].map(f => [f, hash(join(dest, f))]));
  const requires = { commands: [...commands], credentials: [...credentials] };
  write(join(dest, 'adapter.json'), { schema_version: 1, kind: 'extension', id, version: draft.version,
    gateway_min: draft.gatewayMin, requires, files });
  const record = { ...draft, requires, packageSha256: hash(join(dest, 'adapter.json')) };
  write(join(repo, 'repository.json'), { schema_version: 1, name: id, catalog: 'catalog/index.json' });
  write(join(repo, 'catalog/index.json'), [record]);
  return { repo, record, sources };
}

// 使用正式网关的 Python 入口，仓库别名稳定，重复安装可复用同一份收据。
export async function install(bundle, root, gateway, { testRoot = false, smoke = false } = {}) {
  const cli = join(gateway, 'dist/cli/asg.js');
  if (!existsSync(cli)) throw Error('请提供已编译的 ASG 目录（包含 dist/cli/asg.js）');
  const python = process.env.ASG_PYTHON || join(gateway, 'runtime/python/interpreter', process.platform === 'win32' ? 'python.exe' : 'bin/python3');
  const { repo, record, sources } = materialize(bundle, root, python);
  const id = record.adapterId;
  const alias = 'pack_' + createHash('sha256').update(id).digest('hex').slice(0, 16);
  const config = join(root, 'repositories.yaml');
  const { parseDocument } = createRequire(cli)('yaml');
  const doc = parseDocument(existsSync(config) ? readFileSync(config, 'utf8') : 'version: 1\nrepositories: {}\n');
  if (doc.errors.length) throw doc.errors[0];
  doc.setIn(['repositories', alias], { type: 'local', enabled: true, path: repo });
  writeFileSync(config, doc.toString());
  if (testRoot) write(join(root, 'gateway.yaml'), {
    gateway: { host: '127.0.0.1', port: 18888 }, logging: { level: 'error', file: '' },
    search: { sources: {}, reverse_image: { enabled: false, sources: [] } },
    embedding: { enabled: false }, browser: { enabled: false }, rerank: { enabled: false },
  });
  const spec = {
    target: { repository:alias, adapterId:id, packageSha256:record.packageSha256 },
    keys: [...new Set(record.capabilities.map(x => x.sourceId))],
    types: record.objects,
    smoke: smoke ? read(join(bundle, 'delivery.json')).smoke : [],
  };
  const code = `import json
spec=json.loads(${JSON.stringify(JSON.stringify(spec))})
ack=install(spec['target'])
caps=[]
for key in spec['keys']:
    # rc.2 迭代分页对象可取全目录，rc.1 返回至多 50 条的列表。
    rows=list(discover(key, match='exact',limit=50))
    if len(rows)==50:
        seen={r['capability'].get('type') for r in rows if r['sourceId']==key}
        for t in spec['types']:
            if key==spec['target']['adapterId'] and t not in seen:
                rows.extend(discover(key+':'+t,tool='object',match='exact'))
    for row in rows:
        if row['sourceId']==key:
            caps.append({k:row[k] for k in ('tool','sourceId','capability')})
tests=[]
for item in spec['smoke']:
    try:
        if item['kind']=='object':
            result=fetch(item['ref'])
            if result['type']!=item['type']: raise ValueError('对象类型错误')
        else:
            engines=[row for row in caps if row['tool']=='search' and row['sourceId']==item['sourceId']]
            result=search(item['query'],engines=engines,categories=engines)
            if not (result.get('results') if isinstance(result,dict) else result): raise ValueError('搜索无可核对结果')
        tests.append({'id':item['id'],'status':'executed'})
    except Exception as e:
        tests.append({'id':item['id'],'status':'error','code':getattr(e,'code',None),'message':str(e)[:250]})
print('ASG_RESULT '+json.dumps({'ack':ack,'capabilities':caps,'smoke':tests}))`;
  const { stdout } = await promisify(execFile)(process.execPath, [cli, '--root', root, 'python', '-c', code], {
    cwd: root, env: { ...process.env, ASG_PYTHON: python }, encoding: 'utf8', timeout: 300000, maxBuffer: 8 << 20,
  }).catch(error => {
    // execFile 会把整个内嵌 Python 和目录数据放进 message；真正的拒绝原因位于 stderr。
    const stderr = error.stderr?.trim();
    if (stderr) error.message = stderr.match(/^AsgError: [\s\S]+/m)?.[0] ?? stderr;
    throw error;
  });
  const line = stdout.split('\n').find(l => l.startsWith('ASG_RESULT '));
  if (!line) throw Error('网关未返回安装结果');
  const report = JSON.parse(line.slice(11));
  if (!report.ack.loaded || report.ack.packageSha256 !== record.packageSha256) throw Error('网关未加载当前交付包');
  const absent = record.capabilities.filter(cap => !report.capabilities.some(x =>
    x.tool === cap.tool && x.sourceId === cap.sourceId && (cap.tool !== 'object' || x.capability.type === cap.capability.type)));
  if (absent.length) throw Error(`正式能力目录缺失：${JSON.stringify(absent)}`);
  write(join(repo, 'catalog/index.json'), [{ ...record, capabilities: report.capabilities }]);
  return { ...report, sources };
}

if (import.meta.main) {
  const [root, gateway = process.env.ASG_GATEWAY_ROOT] = process.argv.slice(2);
  if (!root || !gateway) throw Error('用法：node install.mjs <ASG 配置根> <ASG 程序目录>');
  const { ack } = await install(import.meta.dirname, resolve(root), resolve(gateway));
  console.log(JSON.stringify(ack));
}
