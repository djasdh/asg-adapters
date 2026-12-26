// 使用本次生产所选的已编译网关，避免在工厂复制一份随版本漂移的 ASG schema。
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';
import { bindTransport } from './install.mjs';
import { searchQuality } from './quality.mjs';

export async function gatewayRules(root) {
  const load = file => import(pathToFileURL(resolve(root, 'dist', file)).href);
  const [manifest, bindings, settings, loader, catalog] = await Promise.all([
    'extensions/manifest.js', 'extensions/bindings.js', 'settings/schema.js',
    'extensions/loader.js', 'engines/source-catalog.js',
  ].map(load));
  return { parseManifest: manifest.parseManifest, parseBindings: bindings.parseAdapterBindings,
    sourceSchema: settings.mcpAdapterOnlySourceSchema, loader, describe: catalog.describeExtensionEngine };
}

export function gatewayManifest(gateway, manifest, add) {
  try { return gateway.parseManifest(JSON.stringify(manifest)); }
  catch (e) {
    // parseManifest 将同一次 schema 解析的所有字段问题按中文分号连接。
    for (const line of e.message.replace(/^asg-extension\.json 校验失败：/, '').split('；')) {
      const [, path, message] = /^([^:]+): (.*)$/s.exec(line) ?? [];
      add('MANIFEST_INVALID', 'adapter/asg-extension.json', path ?? '', message ?? line);
    }
  }
}

export function gatewaySources(gateway, config, id, add) {
  const sources = config.search?.sources;
  if (!sources || typeof sources !== 'object' || Array.isArray(sources)) return;
  const projected = Object.create(null);
  const file = 'adapter/gateway.yaml';
  const valid = { type:'mcp', adapter_only:true, tool:'check', transport:{type:'stdio', command:process.execPath} };
  const parse = raw => gateway.parseBindings(JSON.stringify(raw), { id, services:['mcp'] }, undefined, {});
  for (const [key, source] of Object.entries(sources)) {
    const path = `search.sources.${key}`;
    // 静态检查不需要构建，替换运行时占位符后使用与安装相同的来源 schema。
    const transport = bindTransport(source?.transport, { type: 'stdio', command: process.execPath });
    const value = { ...source, transport };
    const result = gateway.sourceSchema.safeParse(value);
    if (!result.success) {
      for (const issue of result.error.issues) {
        for (const name of issue.keys ?? ['']) {
          const field = [path, ...issue.path, name].filter(k => k !== '').join('.');
          add('SOURCE_SCHEMA_INVALID', file, field, issue.message);
        }
      }
    }
    // 逐项验证键名，避免某一来源出错掩盖后续来源。仅替代已报错的数据来检查键名。
    const candidate = result.success ? value : valid;
    try {
      parse({ search:{sources:{[key]:candidate}}, extensions:{[id]:{mcp_sources:[key]}} });
      projected[key] = candidate;
    } catch (e) { add('SOURCE_KEY_INVALID', file, path, e.message); }
  }
  if (!Object.keys(projected).length) return;
  const raw = { ...config, search: { ...config.search, sources: projected } };
  try {
    parse(raw);
    return raw;
  } catch (e) { add('BINDINGS_INVALID', file, '', e.message); }
}

// 用正式 V1 加载器检查隔离目录中的入口，不安装、不启动上游、不写入网关用户目录。
export async function gatewayEntry({ gateway, parsed, projected, entry, module, strict }, { add }) {
  // 清单未写完或自身有错时仍可让正式加载器检查独立的 engine 导出。
  const manifest = parsed ?? { api_version:2, id:'asg-preflight', name:'校验', entry:'index.mjs',
    version:'0.0.0', provides:module.engine ? ['search'] : [] };
  const root = await mkdtemp(join(tmpdir(), 'asg-preflight-'));
  try {
    const dir = join(root, 'preview');
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'index.mjs'), entry);
    // 其他输入不齐时仍独立检查入口；不得把占位配置反馈为真实安装收据。
    const preview = { ...manifest, ...(typeof module.resolve === 'function' ? {} : {objects:[]}) };
    if (projected?.extensions?.[manifest.id]) await writeFile(join(dir, 'gateway.yaml'), JSON.stringify(projected));
    else preview.services = preview.services?.filter(s => s !== 'mcp');
    const loader = new gateway.loader.ExtensionLoader(root, { env:{} });
    const receipt = { schemaVersion:1, id:manifest.id, version:manifest.version, repository:'preview',
      origin:{type:'local', path:root}, revision:'0'.repeat(40), packageSha256:'0'.repeat(64), installedAt:new Date().toISOString() };
    try {
      await loader.loadPersisted({ dir, manifest:preview, receipt, requires:{commands:[], credentials:[]}, changed:false });
    } catch (e) {
      const path = e.message.match(/\bengine\.\w+/)?.[0] ?? '';
      add(path === 'engine.id' ? 'ENGINE_ID_MISMATCH' : 'ENTRY_INVALID', 'adapter/index.mjs', path, e.message);
      return;
    }
    if (!parsed) return;
    const rows = [];
    for (const engine of loader.result.engines) {
      if (!manifest.search_engines?.some(e => e.id === engine.id)) {
        add('ENGINE_UNDECLARED', 'adapter/index.mjs', 'engine.id', `${engine.id} 与清单中的搜索身份不一致`);
        continue;
      }
      const source = gateway.describe(engine, { config:{search:{}}, secrets:{} });
      for (const capability of source.capabilities) rows.push({tool:'search', sourceId:engine.id, capability});
    }
    if (strict) searchQuality(manifest, rows, add);
  } finally { await rm(root, { recursive: true, force: true }); }
}
