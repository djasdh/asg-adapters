import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { assertReady, diagnostics } from './diagnostics.mjs';

const text = value => typeof value === 'string' && value.trim() !== '';
const array = value => Array.isArray(value) ? value : [];
const manifestFile = 'adapter/asg-extension.json';
const businessFile = 'business.dag.json';

// 网关会为缺少说明的搜索能力填入类别说明；这些文字不能说明实际业务。
const categoryDescriptions = new Set([
  '通用网页搜索', '新闻资讯', '财经与市场', '图片搜索', '视频搜索', '学术与科研', '学术（历史独立类别）',
  '地图', '音乐', 'IT 与技术', '文件', '社交媒体', '其他', '以图搜图',
]);
const normalize = value => value.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const genericWords = /待补充|暂无|示例|测试|占位|通用|业务|网页|根据|通过|按照|按|关键词|关键字|编号|查询|读取|获取|搜索|检索|返回|结果|数据|对象|详情|信息|描述|能力|接口|服务|工具|mcp|api|general|web|search|find|get|read|fetch|query|object|data|details?|results?|description|tool|test|example|keywords?|by|id/g;

function metadata(item, file, path, identifiers, add) {
  const label = text(item?.description) && normalize(item.description);
  const content = label && label.replace(genericWords, '');
  if (!content || /^(todo|tbd|na|none|null|unknown|placeholder)$/.test(content) ||
      identifiers.some(id => text(id) && label === normalize(id))) {
    add('DESCRIPTION_INVALID', file, `${path}.description`, '请具体说明可查询的业务内容，不能只写标识或占位词');
  }
  for (const key of ['aliases','examples']) {
    const values = array(item?.[key]);
    if (!values.length) add('METADATA_MISSING', file, `${path}.${key}`, '需要非空字符串数组');
    values.forEach((v,i) => {
      if (!text(v)) add('METADATA_INVALID', file, `${path}.${key}[${i}]`, '需要非空字符串');
    });
  }
}

export function matchesRef(ref, adapterId, type) {
  const prefix = `${adapterId}@${type}=`;
  if (!text(ref) || !ref.startsWith(prefix) || /[\0\r\n]/.test(ref)) return false;
  const address = ref.slice(prefix.length);
  return address !== '' && address === address.trim();
}

function checkRef(ref, file, path, id, type, add) {
  if (text(id) && text(type) && !matchesRef(ref, id, type)) {
    add('REF_TYPE_MISMATCH', file, path, `应为 ${id}@${type}=非空地址`);
  }
}

// 参数来源边是发现依赖，不能从输出链接反推。允许旧图保留自由文本说明。
export function checkInputs(node, nodes, add = (code, file, path, message) => {
  throw Object.assign(Error(`${file}.${path}：${message}`), { code });
}, path = node.id) {
  const inputs = node.inputSources;
  if (inputs === undefined) return;
  const label = `${path}.inputSources`;
  if (!inputs || typeof inputs !== 'object' || Array.isArray(inputs)) {
    add('INPUT_SOURCE_INVALID', businessFile, label, '需要参数名到来源的映射');
    return;
  }
  for (const [key, source] of Object.entries(inputs)) {
    const field = `${label}.${key}`;
    if (!text(key) || !['user','node','internal'].includes(source?.kind)) {
      add('INPUT_SOURCE_INVALID', businessFile, `${field}.kind`, '需要参数名和 user、node 或 internal');
    }
    if (!text(source?.description)) add('INPUT_SOURCE_INVALID', businessFile, `${field}.description`, '需要参数含义');
    if (source?.kind !== 'node') continue;
    if (source.node === node.id) add('INPUT_DEPENDENCY_MISSING', businessFile, `${field}.node`, '不能依赖自己，分页回链应使用 links 而非自环');
    else if (!nodes.has(source.node)) add('INPUT_NODE_MISSING', businessFile, `${field}.node`, `上游节点不存在：${source.node}`);
    else if (!array(node.dependsOn).includes(source.node)) {
      add('INPUT_DEPENDENCY_MISSING', businessFile, `${field}.node`, `${node.id} 的 dependsOn 缺少 ${source.node}`);
    }
    if (!text(source.path)) add('INPUT_PATH_MISSING', businessFile, `${field}.path`, '需要上游输出字段路径');
  }
}

export function objectQuality(manifest, id, add) {
  const types = new Set();
  for (const [i, object] of array(manifest.objects).entries()) {
    const path = `objects[${i}]`, type = object?.type;
    if (!text(type) || !/^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/.test(type)) {
      add('OBJECT_TYPE_INVALID', manifestFile, `${path}.type`, '需要小写蛇形名称');
    } else if (types.has(type)) add('OBJECT_TYPE_DUPLICATE', manifestFile, `${path}.type`, `重复声明 ${type}`);
    types.add(type);
    checkRef(object?.ref_syntax, manifestFile, `${path}.ref_syntax`, id, type, add);
    metadata(object, manifestFile, path, [id, type], add);
    array(object?.examples).forEach((ref, j) => checkRef(ref, manifestFile, `${path}.examples[${j}]`, id, type, add));
  }
  if (!types.size) add('OBJECTS_MISSING', manifestFile, 'objects', '缺少对象');
}

export function businessQuality(business, id, add) {
  const nodes = new Set(array(business.nodes).map(n => n?.id).filter(text));
  for (const [i, node] of array(business.nodes).entries()) {
    if (!node) continue;
    const path = `nodes[${i}]`;
    checkInputs(node, nodes, add, path);
    if (node.kind !== 'object') continue;
    checkRef(node.ref, businessFile, `${path}.ref`, id, node.type, add);
    if (node.examples !== undefined && !Array.isArray(node.examples)) add('EXAMPLES_INVALID', businessFile, `${path}.examples`, '需要引用数组');
    array(node.examples).forEach((ref, j) => checkRef(ref, businessFile, `${path}.examples[${j}]`, id, node.type, add));
  }
}

export function coverage(manifest, business, add) {
  if (!Array.isArray(business.nodes) || !Array.isArray(manifest.objects)) return;
  const types = new Set(manifest.objects.map(o => o?.type));
  const produced = new Set(business.nodes.filter(n => n?.kind === 'object').map(n => n.type));
  for (const [i, object] of manifest.objects.entries()) {
    if (text(object?.type) && !produced.has(object.type)) {
      add('TYPE_COVERAGE_MISSING', manifestFile, `objects[${i}].type`, `对象 ${object.type} 缺少可冷读的业务节点`);
    }
  }
  const engines = array(manifest.search_engines);
  const search = business.nodes.some(n => n?.kind === 'search');
  if (engines.length !== Number(search)) {
    add('SEARCH_DECLARATION_MISMATCH', manifestFile, 'search_engines', '搜索节点、provides 和 search_engines 不一致');
  }
  for (const [i, n] of business.nodes.entries()) {
    if (text(n?.type) && !types.has(n.type)) add('TYPE_NOT_DECLARED', businessFile, `nodes[${i}].type`, `未声明 ${n.type}`);
    if (n?.kind === 'search' && engines.length === 1 && n.sourceId !== undefined && n.sourceId !== engines[0]?.id) {
      add('SEARCH_SOURCE_MISMATCH', businessFile, `nodes[${i}].sourceId`, `搜索源应为 ${engines[0]?.id}`);
    }
  }
}

export function searchQuality(manifest, capabilities, add) {
  for (const engine of array(manifest.search_engines)) {
    const source = engine?.id;
    const rows = array(capabilities).filter(row => row?.tool === 'search' && row.sourceId === source);
    const field = `capabilities.search.${source}`;
    if (!rows.length) add('SEARCH_UNDISCOVERED', 'adapter/index.mjs', field, '未发现搜索能力');
    for (const { capability: cap } of rows) {
      const path = `${field}.${cap?.category ?? '?'}`;
      metadata(cap, 'adapter/index.mjs', path, [manifest.id, source, cap?.category], add);
      if (categoryDescriptions.has(cap?.description?.trim?.())) {
        add('DESCRIPTION_GENERIC', 'adapter/index.mjs', `${path}.description`, '不能只用网关类别说明');
      }
    }
  }
}

// 同时供离线元数据审核使用，不要求构建目录或启动上游。
export async function checkQuality(cwd, capabilities) {
  const [task, manifest, business] = await Promise.all(['task.json', manifestFile, businessFile]
    .map(async file => JSON.parse(await readFile(join(cwd, file), 'utf8'))));
  const d = diagnostics();
  if (!text(task.adapterId) || manifest.id !== task.adapterId) d.add('MANIFEST_ID_MISMATCH', manifestFile, 'id', '与 task.json.adapterId 不一致');
  if (!Array.isArray(business.nodes) || !business.nodes.length) d.add('BUSINESS_EMPTY', businessFile, 'nodes', '缺少业务节点');
  if (manifest.search_engines !== undefined && !Array.isArray(manifest.search_engines)) d.add('ENGINES_INVALID', manifestFile, 'search_engines', '需要搜索引擎数组');
  objectQuality(manifest, task.adapterId, d.add);
  businessQuality(business, task.adapterId, d.add);
  coverage(manifest, business, d.add);
  searchQuality(manifest, capabilities, d.add);
  assertReady(d.result());
}
