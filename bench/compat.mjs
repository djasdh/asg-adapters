// node bench/compat.mjs <老批次> <新批次> [--strict]
// 只读静态比对旧引用兼容性；不执行适配器、不访问上游、不修改任何文件。
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

const usage = '用法：node bench/compat.mjs <老批次> <新批次> [--strict]';
const notice = '静态只读比对：只检查交付清单声明兼容性，不执行适配器、不发请求，不能证明旧引用实际可读或不可读。';
const sorted = values => [...values].sort();
const unique = values => [...new Set(values)];

function readBatch(root, label) {
  if (!existsSync(root)) throw Error(`${label}批次目录不存在`);
  const adapters = new Map();
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const id = entry.name;
    if (!entry.isDirectory() || id.startsWith('.') || /\.previous-\d+$/.test(id)) continue;
    const file = join(root, id, 'delivery', 'asg-extension.json');
    let isFile = false;
    try { isFile = statSync(file).isFile(); } catch {}
    if (!isFile) continue;
    try { adapters.set(id, JSON.parse(readFileSync(file, 'utf8'))); }
    catch { throw Error(`${label}批次 ${id} 的 delivery/asg-extension.json 无效`); }
  }
  if (!adapters.size) throw Error(`${label}批次没有可比的交付清单`);
  return adapters;
}

const shape = syntax => syntax.replace(/<[^<>]+>/g, '<*>');
const placeholders = syntax => [...syntax.matchAll(/<([^<>]+)>/g)].map(match => match[1]);
const objectsOf = manifest => new Map((Array.isArray(manifest.objects) ? manifest.objects : [])
  .filter(object => typeof object?.type === 'string').map(object => [object.type, object]));
const engineIds = manifest => sorted(new Set((Array.isArray(manifest.search_engines) ? manifest.search_engines : [])
  .map(engine => engine?.id).filter(id => typeof id === 'string')));

function compare(id, oldManifest, newManifest) {
  const oldObjects = objectsOf(oldManifest), newObjects = objectsOf(newManifest);
  const removedObjects = sorted([...oldObjects.keys()].filter(type => !newObjects.has(type)));
  const refSyntaxChanged = [], placeholderOnly = [], examplesChanged = [];
  const shared = [...oldObjects.keys()].filter(type => newObjects.has(type)).sort();
  for (const type of shared) {
    const oldObject = oldObjects.get(type), newObject = newObjects.get(type);
    const oldSyntax = typeof oldObject.ref_syntax === 'string' ? oldObject.ref_syntax : null;
    const newSyntax = typeof newObject.ref_syntax === 'string' ? newObject.ref_syntax : null;
    if (oldSyntax !== newSyntax) {
      if (oldSyntax !== null && newSyntax !== null && shape(oldSyntax) === shape(newSyntax)) {
        placeholderOnly.push({ type, old: oldSyntax, new: newSyntax,
          oldPlaceholders: placeholders(oldSyntax), newPlaceholders: placeholders(newSyntax) });
      } else {
        refSyntaxChanged.push({ type, old: oldSyntax, new: newSyntax });
      }
    }
    const oldExamples = unique((Array.isArray(oldObject.examples) ? oldObject.examples : []).filter(value => typeof value === 'string'));
    const newExamples = unique((Array.isArray(newObject.examples) ? newObject.examples : []).filter(value => typeof value === 'string'));
    const oldSet = new Set(oldExamples), newSet = new Set(newExamples);
    const removed = oldExamples.filter(value => !newSet.has(value));
    const added = newExamples.filter(value => !oldSet.has(value));
    if (removed.length || added.length) examplesChanged.push({ type, removed, added });
  }
  const oldSearch = engineIds(oldManifest), newSearch = engineIds(newManifest);
  const search = { old: oldSearch, new: newSearch,
    removed: oldSearch.filter(value => !newSearch.includes(value)),
    added: newSearch.filter(value => !oldSearch.includes(value)) };
  const oldId = typeof oldManifest.id === 'string' ? oldManifest.id : null;
  const newId = typeof newManifest.id === 'string' ? newManifest.id : null;
  const idChanged = oldId !== newId;
  const manualRegression = idChanged || removedObjects.length > 0 || refSyntaxChanged.length > 0 || search.removed.length > 0;
  return { id: { old: oldId, new: newId, changed: idChanged },
    objects: { removed: removedObjects }, refSyntaxChanged, placeholderOnly, examplesChanged, search, manualRegression };
}

async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { strict: { type: 'boolean' }, help: { type: 'boolean' } } });
  if (values.help) return console.log(usage);
  if (positionals.length !== 2) throw Error(usage);
  const oldBatch = readBatch(resolve(positionals[0]), '老');
  const newBatch = readBatch(resolve(positionals[1]), '新');
  for (const id of newBatch.keys()) if (!oldBatch.has(id)) throw Error(`新批次包含老批次没有的适配器：${id}`);
  const adapters = {};
  for (const id of sorted(newBatch.keys())) adapters[id] = compare(id, oldBatch.get(id), newBatch.get(id));
  const summary = { adapters: Object.keys(adapters).length, idChanged: 0, removedObjects: 0, refSyntaxChanged: 0,
    placeholderOnly: 0, examplesChanged: 0, removedSearch: 0, addedSearch: 0, manualRegression: 0 };
  for (const item of Object.values(adapters)) {
    if (item.id.changed) summary.idChanged++;
    summary.removedObjects += item.objects.removed.length;
    summary.refSyntaxChanged += item.refSyntaxChanged.length;
    summary.placeholderOnly += item.placeholderOnly.length;
    summary.examplesChanged += item.examplesChanged.length;
    summary.removedSearch += item.search.removed.length;
    summary.addedSearch += item.search.added.length;
    if (item.manualRegression) summary.manualRegression++;
  }
  const strictFailed = Boolean(values.strict) && summary.manualRegression > 0;
  const report = { notice, strict: Boolean(values.strict), strictFailed, summary, adapters };
  console.error(`${summary.adapters} 个适配器：id 变化 ${summary.idChanged}，删除对象类型 ${summary.removedObjects}，` +
    `引用语法变化 ${summary.refSyntaxChanged}，仅占位符改名 ${summary.placeholderOnly}，示例变化 ${summary.examplesChanged}，` +
    `删除搜索身份 ${summary.removedSearch}，新增搜索身份 ${summary.addedSearch}；需人工回归 ${summary.manualRegression} 个` +
    `${values.strict ? (strictFailed ? '，严格模式未通过' : '，严格模式通过') : ''}。${notice}`);
  console.log(JSON.stringify(report, null, 2));
  if (strictFailed) process.exitCode = 1;
}

main().catch(error => {
  console.error(String(error?.message ?? '兼容性比对失败').replace(/(?:\/[^\s，。；]+)+/g, '[路径已省略]'));
  process.exitCode = 1;
});
