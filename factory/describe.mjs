// 确定性元数据提取与补充工具：不调用模型、不重新打包、不执行上游。
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';

const USAGE = `用法：
  node factory/describe.mjs extract <已有工作区根> --out <文件.jsonl>
  node factory/describe.mjs apply <旧工作区根> --input <补充描述.jsonl> --out <新目录>`;

const FIELD_LIMIT = 400;
const EXAMPLE_LIMIT = 240;
const MAX_EXTRACT_EXAMPLES = 3;
const README_LIMIT = 900;

const isRecord = value => typeof value === 'object' && value !== null && !Array.isArray(value);
const isText = value => typeof value === 'string' && value.trim() !== '';
const sha256 = data => createHash('sha256').update(data).digest('hex');
const clip = (text, max) => (text.length <= max ? text : `${text.slice(0, max - 1)}…`);

async function readJsonFile(file, label) {
  let raw;
  try {
    raw = await readFile(file, 'utf8');
  } catch (error) {
    throw Error(`${label} 无法读取：${error.code ?? error.message}`);
  }
  try {
    return JSON.parse(raw);
  } catch {
    throw Error(`${label} 不是合法 JSON`);
  }
}

async function readJsonIfExists(file, label) {
  let raw;
  try {
    raw = await readFile(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return undefined;
    throw Error(`${label} 无法读取：${error.code ?? error.message}`);
  }
  try {
    return JSON.parse(raw);
  } catch {
    throw Error(`${label} 不是合法 JSON`);
  }
}

// 提取时去除本机路径、凭据样式片段与多余空白，保证资料简短且不携带敏感原文。
const PATH_RE = /(?:file:\/\/\/[^\s`"'，。；）)\]]+|~\/[^\s`"'，。；）)\]]+|(?<![\w:/])\.\.?\/[^\s`"'，。；）)\]]+|\/(?:home|tmp|Users|var|etc|opt|root|mnt|workspace|data)\/[^\s`"'，。；）)\]]+|[A-Za-z]:\\[^\s`"'，。；）)\]]+)/g;
const SECRET_RES = [
  /\b(?:sk|pk|ghp|gho|ghs|xox[baprs])[-_][A-Za-z0-9_-]{8,}\b/g,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}\b/gi,
];
const README_SKIP_SECTION = /(?:部署|凭据|凭证|测试|证据|观测|实验|自检|检查|检验|未覆盖|限制|安装|构建|打包|文件|robots|隐私|安全|credential|deploy|install|setup|evidence|testing)/i;
const README_SKIP_LINE = /(?:凭据|凭证|credential|secret|api[_ -]?key|access[_ -]?token|refresh[_ -]?token|password|passwd|private key|env:[A-Z]|export\s+[A-Z_][A-Z0-9_]*=|observations?\/|experiments?\/|\.trace\.json|file:\/\/|\/(?:home|tmp|Users|var|etc|opt|root|mnt)\/|[A-Za-z]:\\|\bBearer\s+|(?:\.\.?\/|~\/)|\b(?:src|docs|adapter|runtime|factory|test|scripts|data)\/[\w./-]+)/i;

function scrubText(value) {
  let text = String(value).replace(PATH_RE, '[路径]');
  for (const re of SECRET_RES) text = text.replace(re, '[凭据]');
  text = text.replace(/\benv:[A-Za-z_][A-Za-z0-9_]*\b/g, '[凭据]');
  return text.replace(/\s+/g, ' ').trim();
}

function cleanField(value, max = FIELD_LIMIT) {
  if (!isText(value)) return undefined;
  const cleaned = scrubText(value);
  return cleaned ? clip(cleaned, max) : undefined;
}

function cleanList(values, maxItems = Infinity, maxChars = EXAMPLE_LIMIT) {
  if (!Array.isArray(values)) return [];
  const result = [];
  for (const value of values) {
    const cleaned = cleanField(value, maxChars);
    if (cleaned && !result.includes(cleaned)) result.push(cleaned);
    if (result.length >= maxItems) break;
  }
  return result;
}

function extractReadmeSnippet(text) {
  const kept = [];
  let inFence = false;
  let skipSection = false;
  let length = 0;
  for (const raw of text.replace(/\r\n/g, '\n').split('\n')) {
    const line = raw.trim();
    if (/^```/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const heading = /^#{1,6}\s+(.*)$/.exec(line);
    if (heading) {
      // 部署、凭据、测试与实验章节不进入业务语义摘录。
      skipSection = README_SKIP_SECTION.test(heading[1]);
      continue;
    }
    if (skipSection || !line || README_SKIP_LINE.test(line) || /^\|?[\s:|-]+\|?$/.test(line)) continue;
    const simplified = line
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/\*\*/g, '')
      .replace(/`/g, '');
    const cleaned = scrubText(simplified);
    if (!cleaned || cleaned === '[路径]' || cleaned === '[凭据]') continue;
    if (length + cleaned.length > README_LIMIT) {
      const remain = README_LIMIT - length;
      if (remain > 20) kept.push(clip(cleaned, remain));
      break;
    }
    kept.push(cleaned);
    length += cleaned.length + 1;
  }
  return kept.join('\n');
}

async function listAdapterIds(root) {
  let entries;
  try {
    entries = await readdir(root, { withFileTypes: true });
  } catch (error) {
    throw Error(`工作区根目录无法读取：${error.code ?? error.message}`);
  }
  const ids = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith('.') || /\.previous-\d+$/.test(entry.name)) continue;
    const dir = join(root, entry.name);
    // 与 bench/discovery.mjs 一致：忽略没有报告、清单或生成记录的辅助目录。
    const marker = existsSync(join(dir, 'delivery/asg-extension.json')) ||
      existsSync(join(dir, 'report.json')) || existsSync(join(dir, 'generation.json'));
    if (!marker) continue;
    if (!existsSync(join(dir, 'delivery/asg-extension.json'))) {
      throw Error(`${entry.name} 缺少 delivery/asg-extension.json`);
    }
    ids.push(entry.name);
  }
  if (!ids.length) throw Error('工作区根目录没有可用的适配器交付包');
  return ids.sort();
}

async function readAdapter(root, id) {
  const dir = join(root, id);
  const manifest = await readJsonFile(join(dir, 'delivery/asg-extension.json'), `${id}/delivery/asg-extension.json`);
  const delivery = await readJsonFile(join(dir, 'delivery/delivery.json'), `${id}/delivery/delivery.json`);
  if (!isRecord(manifest) || manifest.id !== id) throw Error(`${id} 的 manifest.id 不一致`);
  if (!isRecord(delivery) || delivery.id !== id) throw Error(`${id} 的 delivery.json id 不一致`);
  return { dir, manifest, delivery };
}

async function extractAdapter(root, id) {
  const { dir, manifest, delivery } = await readAdapter(root, id);
  const task = await readJsonIfExists(join(dir, 'task.json'), `${id}/task.json`);
  if (task && task.adapterId !== undefined && task.adapterId !== id) {
    throw Error(`${id} 的 task.json adapterId 不一致`);
  }
  const report = await readJsonIfExists(join(dir, 'report.json'), `${id}/report.json`);
  if (report && report.adapterId !== undefined && report.adapterId !== id) {
    throw Error(`${id} 的 report.json adapterId 不一致`);
  }
  if (!Array.isArray(manifest.objects)) throw Error(`${id} 的 manifest 缺少 objects 数组`);

  const objects = manifest.objects.map(object => {
    if (!isRecord(object) || !isText(object.type)) throw Error(`${id} 的 manifest 对象类型无效`);
    const item = { type: object.type };
    if (object.ref_syntax) item.syntax = cleanField(object.ref_syntax);
    const description = cleanField(object.description);
    if (description) item.description = description;
    const aliases = cleanList(object.aliases);
    if (aliases.length) item.aliases = aliases;
    const examples = cleanList(object.examples, MAX_EXTRACT_EXAMPLES);
    if (examples.length) item.examples = examples;
    return item;
  });

  const reportCaps = Array.isArray(report?.gateway?.capabilities) ? report.gateway.capabilities
    : Array.isArray(delivery?.draft?.capabilities) ? delivery.draft.capabilities : [];
  const engines = Array.isArray(manifest.search_engines) ? manifest.search_engines : [];
  const search = engines.map(engine => {
    if (!isRecord(engine) || !isText(engine.id)) throw Error(`${id} 的 search_engines 记录无效`);
    const item = { id: engine.id };
    const name = cleanField(engine.name);
    if (name) item.name = name;
    const description = cleanField(engine.description);
    if (description) item.description = description;
    const capabilities = reportCaps
      .filter(cap => isRecord(cap) && cap.tool === 'search' && cap.sourceId === engine.id && isRecord(cap.capability))
      .map(({ capability }) => {
        const entry = { category: capability.category, requiresQuery: capability.requiresQuery === true };
        const capDescription = cleanField(capability.description);
        if (capDescription) entry.description = capDescription;
        const aliases = cleanList(capability.aliases);
        if (aliases.length) entry.aliases = aliases;
        const examples = cleanList(capability.examples, MAX_EXTRACT_EXAMPLES);
        if (examples.length) entry.examples = examples;
        return entry;
      });
    item.capabilities = capabilities;
    return item;
  });

  const sources = isRecord(delivery.sources) ? delivery.sources : {};
  const tools = Object.entries(sources)
    .map(([source, config]) => {
      const item = { source };
      const tool = cleanField(config?.tool, 160);
      if (tool) item.tool = tool;
      return item;
    })
    .sort((a, b) => a.source.localeCompare(b.source));
  const readmeFile = join(dir, 'delivery/README.md');
  const readme = existsSync(readmeFile) ? extractReadmeSnippet(await readFile(readmeFile, 'utf8')) : '';

  const adapterName = cleanField(manifest.name, 200) ?? cleanField(task?.name, 200) ?? cleanField(delivery?.draft?.name, 200) ?? id;
  const description = cleanField(manifest.description, 600) ?? cleanField(delivery?.draft?.description, 600);
  const domain = cleanField(task?.domain, 100) ?? cleanField(delivery?.draft?.domain, 100) ?? null;
  const repo = cleanField(task?.repo, 240) ?? cleanField(delivery?.draft?.repo, 240) ?? null;
  return {
    adapterId: id,
    name: adapterName,
    domain,
    repo,
    ...(description ? { description } : {}),
    objects,
    search,
    tools,
    readme,
  };
}

export async function extractWorkspace(rootArg, outArg) {
  if (!isText(rootArg) || !isText(outArg)) throw Error(USAGE);
  const root = resolve(rootArg);
  const out = resolve(outArg);
  const ids = await listAdapterIds(root);
  const rows = [];
  for (const id of ids) rows.push(await extractAdapter(root, id));
  const text = rows.map(row => JSON.stringify(row)).join('\n') + '\n';
  await mkdir(dirname(out), { recursive: true });
  const scratch = await mkdtemp(join(dirname(out), '.describe-extract-'));
  try {
    const temp = join(scratch, basename(out));
    await writeFile(temp, text);
    await rename(temp, out);
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
  return { mode: 'extract', adapters: rows.length, out };
}

function requireText(value, field) {
  if (!isText(value)) throw Error(`${field} 需要非空字符串`);
  return value.trim();
}

function requireAliases(value, field) {
  if (!Array.isArray(value) || value.length === 0) throw Error(`${field} 需要非空字符串数组`);
  const result = [];
  for (const [index, item] of value.entries()) {
    const alias = requireText(item, `${field}[${index}]`);
    if (!result.includes(alias)) result.push(alias);
  }
  return result;
}

function validateInputRecord(raw, line, validIds) {
  if (!isRecord(raw)) throw Error(`输入第 ${line} 行需要对象`);
  const allowed = new Set(['adapterId', 'name', 'description', 'objects', 'search']);
  for (const key of Object.keys(raw)) {
    if (!allowed.has(key)) throw Error(`输入第 ${line} 行含未知字段：${key}`);
  }
  const adapterId = requireText(raw.adapterId, `输入第 ${line} 行 adapterId`);
  if (!validIds.has(adapterId)) throw Error(`输入第 ${line} 行未知适配器 ID：${adapterId}`);
  const name = requireText(raw.name, `输入第 ${line} 行 name`);
  const description = requireText(raw.description, `输入第 ${line} 行 description`);
  if (!isRecord(raw.objects)) throw Error(`输入第 ${line} 行 objects 需要对象`);
  const objectEntries = Object.entries(raw.objects);
  if (!objectEntries.length) throw Error(`输入第 ${line} 行 objects 不能为空`);
  const objects = Object.create(null);
  for (const [type, value] of objectEntries) {
    if (!isText(type)) throw Error(`输入第 ${line} 行存在空对象类型`);
    if (!isRecord(value)) throw Error(`输入第 ${line} 行 objects.${type} 需要对象`);
    for (const key of Object.keys(value)) {
      if (!['description', 'aliases'].includes(key)) {
        throw Error(`输入第 ${line} 行 objects.${type} 含未知字段：${key}`);
      }
    }
    objects[type] = {
      description: requireText(value.description, `输入第 ${line} 行 objects.${type}.description`),
      aliases: requireAliases(value.aliases, `输入第 ${line} 行 objects.${type}.aliases`),
    };
  }
  let search;
  if (raw.search !== undefined) {
    if (!isRecord(raw.search)) throw Error(`输入第 ${line} 行 search 需要对象`);
    for (const key of Object.keys(raw.search)) {
      if (!['description', 'aliases'].includes(key)) throw Error(`输入第 ${line} 行 search 含未知字段：${key}`);
    }
    search = {
      description: requireText(raw.search.description, `输入第 ${line} 行 search.description`),
      aliases: requireAliases(raw.search.aliases, `输入第 ${line} 行 search.aliases`),
    };
  }
  return { adapterId, name, description, objects, ...(search ? { search } : {}) };
}

async function readInput(inputFile, validIds) {
  let raw;
  try {
    raw = await readFile(inputFile, 'utf8');
  } catch (error) {
    throw Error(`输入文件无法读取：${error.code ?? error.message}`);
  }
  const records = new Map();
  const lines = raw.replace(/\r\n/g, '\n').split('\n');
  for (const [index, line] of lines.entries()) {
    const text = line.trim();
    if (!text) continue;
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw Error(`输入第 ${index + 1} 行不是合法 JSON`);
    }
    const record = validateInputRecord(parsed, index + 1, validIds);
    if (records.has(record.adapterId)) throw Error(`输入第 ${index + 1} 行重复适配器 ID：${record.adapterId}`);
    records.set(record.adapterId, record);
  }
  if (!records.size) throw Error('输入文件没有任何补充描述记录');
  return records;
}

function distinctSearchCategories(caps, engineId) {
  const categories = new Set();
  for (const cap of caps) {
    if (!isRecord(cap) || cap.tool !== 'search' || cap.sourceId !== engineId || !isRecord(cap.capability)) continue;
    if (isText(cap.capability.category)) categories.add(cap.capability.category.trim().toLowerCase());
  }
  return categories;
}

function projectCapabilities(id, manifest, baselineCaps) {
  const baseline = Array.isArray(baselineCaps) ? baselineCaps : [];
  const capabilities = [];
  for (const object of manifest.objects ?? []) {
    if (!isRecord(object) || !isText(object.type)) continue;
    const capability = { type: object.type, searchable: object.searchable === true };
    if (Array.isArray(object.aliases) && object.aliases.length) capability.aliases = [...object.aliases];
    if (isText(object.description)) capability.description = object.description;
    if (isText(object.ref_syntax)) capability.refSyntax = object.ref_syntax;
    if (Array.isArray(object.examples) && object.examples.length) capability.examples = [...object.examples];
    capabilities.push({ tool: 'object', sourceId: id, capability });
  }
  for (const engine of manifest.search_engines ?? []) {
    if (!isRecord(engine) || !isText(engine.id)) continue;
    const bases = baseline.filter(cap => isRecord(cap) && cap.tool === 'search' &&
      cap.sourceId === engine.id && isRecord(cap.capability)).map(cap => cap.capability);
    // 与网关 loader 一致：discovery 仅对单类别搜索能力生效，多类别保持各自声明。
    const singleCategory = distinctSearchCategories(baseline, engine.id).size <= 1;
    const discovery = singleCategory && isRecord(engine.discovery) ? engine.discovery : undefined;
    const discoveryDescription = isText(discovery?.description) ? discovery.description : undefined;
    const discoveryAliases = Array.isArray(discovery?.aliases) ? discovery.aliases : undefined;
    for (const base of bases.length ? bases : [undefined]) {
      const capability = {
        category: isText(base?.category) ? base.category : 'general',
        requiresQuery: typeof base?.requiresQuery === 'boolean' ? base.requiresQuery : true,
      };
      const description = discoveryDescription ??
        (isText(base?.description) ? base.description
          : isText(engine.description) ? engine.description
            : isText(manifest.description) ? manifest.description : undefined);
      if (description) capability.description = description;
      const aliases = discoveryAliases ?? (Array.isArray(base?.aliases) ? base.aliases : undefined);
      if (aliases?.length) capability.aliases = [...aliases];
      if (Array.isArray(base?.examples) && base.examples.length) capability.examples = [...base.examples];
      capabilities.push({ tool: 'search', sourceId: engine.id, capability });
    }
  }
  return capabilities;
}

function projectedReport(id, capabilities, delivery, applied) {
  return {
    adapterId: id,
    state: 'metadata-projected',
    projection: true,
    expected: true,
    verified: false,
    verification: {
      state: 'projected',
      projection: true,
      expected: true,
      gatewayTested: false,
      note: '仅元数据投影，未调用正式 ASG 网关安装、discover 或 smoke，也不沿用旧网关实测结论；不能视为验收通过。',
    },
    metadata: {
      mode: 'describe.apply',
      applied,
      runtimeSha256: delivery.runtime?.sha256 ?? null,
      runtimeFile: delivery.runtime?.file ?? null,
      runtimeUnchanged: Boolean(delivery.runtime?.sha256),
    },
    gateway: {
      capabilities,
      source: 'projection',
      projection: true,
      expected: true,
      verified: false,
      note: '按更新后的 manifest（含 search_engines[].discovery 单类别能力元数据）、保留的原始入口字节与补充描述生成预期能力目录，仅用于 bench/discovery.mjs 离线对照；未调用正式 ASG 网关安装、discover 或 smoke，不能视为实测验收；正式安装后以 ASG discover 实际结果为准。',
    },
  };
}

async function applyOne(root, record, tempRoot) {
  const id = record.adapterId;
  const { dir, manifest, delivery } = await readAdapter(root, id);
  if (manifest.api_version !== 2 || manifest.entry !== 'index.mjs') {
    throw Error(`${id} 的 manifest 不是可交付的 V2 index.mjs 包`);
  }
  const deliveryDir = join(dir, 'delivery');
  const requiredFiles = ['index.mjs', 'install.mjs'];
  for (const name of requiredFiles) {
    if (!existsSync(join(deliveryDir, name))) throw Error(`${id} 缺少 delivery/${name}`);
  }
  const indexBytes = await readFile(join(deliveryDir, 'index.mjs'));
  const installBytes = await readFile(join(deliveryDir, 'install.mjs'));
  const sourceReport = await readJsonIfExists(join(dir, 'report.json'), `${id}/report.json`);
  if (sourceReport && sourceReport.adapterId !== id) throw Error(`${id} 的 report.json adapterId 不一致`);
  const task = await readJsonIfExists(join(dir, 'task.json'), `${id}/task.json`);
  if (task && task.adapterId !== undefined && task.adapterId !== id) throw Error(`${id} 的 task.json adapterId 不一致`);

  if (!Array.isArray(manifest.objects) || !manifest.objects.length) throw Error(`${id} 的 manifest 没有对象`);
  const types = new Map();
  for (const object of manifest.objects) {
    if (!isRecord(object) || !isText(object.type)) throw Error(`${id} 的 manifest 对象类型无效`);
    if (types.has(object.type)) throw Error(`${id} 的 manifest 对象重复：${object.type}`);
    types.set(object.type, object);
  }
  for (const type of Object.keys(record.objects)) {
    if (!types.has(type)) throw Error(`适配器 ${id} 不存在对象类型：${type}`);
  }

  const newManifest = structuredClone(manifest);
  newManifest.name = record.name;
  newManifest.description = record.description;
  const objectByType = new Map(newManifest.objects.map(object => [object.type, object]));
  for (const [type, value] of Object.entries(record.objects)) {
    const target = objectByType.get(type);
    target.description = value.description;
    target.aliases = [...value.aliases];
  }

  const baselineCaps = Array.isArray(sourceReport?.gateway?.capabilities)
    ? sourceReport.gateway.capabilities
    : Array.isArray(delivery?.draft?.capabilities) ? delivery.draft.capabilities : [];

  if (record.search) {
    if (!Array.isArray(newManifest.search_engines) || !newManifest.search_engines.length) {
      throw Error(`适配器 ${id} 没有搜索能力，不能补充 search`);
    }
    for (const engine of newManifest.search_engines) {
      if (!isRecord(engine) || !isText(engine.id)) throw Error(`${id} 的 search_engines 记录无效`);
      // 单一 discovery 无法区分多类别各自说明与别名，明确拒绝以免覆盖独立语义。
      if (distinctSearchCategories(baselineCaps, engine.id).size > 1) {
        throw Error(`适配器 ${id} 的搜索源 ${engine.id} 声明多个类别，拒绝用单一 discovery 升级以避免歧义`);
      }
      engine.discovery = {
        description: record.search.description,
        aliases: [...record.search.aliases],
      };
    }
  }

  const runtime = delivery.runtime;
  let runtimeBytes;
  if (runtime != null) {
    if (!isRecord(runtime) || !isText(runtime.file) || !isText(runtime.sha256) ||
        basename(runtime.file) !== runtime.file || runtime.file === '.' || runtime.file === '..') {
      throw Error(`${id} 的 delivery.runtime 无效`);
    }
    const runtimePath = join(deliveryDir, runtime.file);
    if (!existsSync(runtimePath)) throw Error(`${id} 缺少运行包 ${runtime.file}`);
    runtimeBytes = await readFile(runtimePath);
    if (sha256(runtimeBytes) !== runtime.sha256) throw Error(`${id} 运行包 SHA 与 delivery.json 不一致`);
  }

  const capabilities = projectCapabilities(id, newManifest, baselineCaps);
  if (!capabilities.length) throw Error(`${id} 没有可投影的能力`);
  const newDelivery = structuredClone(delivery);
  newDelivery.draft = {
    ...(isRecord(newDelivery.draft) ? newDelivery.draft : {}),
    name: record.name,
    description: record.description,
    capabilities,
  };

  const applied = { objects: Object.keys(record.objects), search: Boolean(record.search) };
  const report = projectedReport(id, capabilities, delivery, applied);
  const destDir = join(tempRoot, id);
  const destDelivery = join(destDir, 'delivery');
  await mkdir(destDelivery, { recursive: true });
  await writeFile(join(destDelivery, 'asg-extension.json'), JSON.stringify(newManifest, null, 2) + '\n');
  await writeFile(join(destDelivery, 'delivery.json'), JSON.stringify(newDelivery, null, 2) + '\n');
  await writeFile(join(destDelivery, 'index.mjs'), indexBytes);
  await writeFile(join(destDelivery, 'install.mjs'), installBytes);
  if (runtimeBytes) await writeFile(join(destDelivery, runtime.file), runtimeBytes);
  const readmeFile = join(deliveryDir, 'README.md');
  if (existsSync(readmeFile)) await writeFile(join(destDelivery, 'README.md'), await readFile(readmeFile));
  await writeFile(join(destDir, 'report.json'), JSON.stringify(report, null, 2) + '\n');
  return {
    adapterId: id,
    runtimeSha256: runtime?.sha256 ?? null,
    objects: applied.objects,
    search: applied.search,
  };
}

export async function applyWorkspace(rootArg, inputArg, outArg) {
  if (!isText(rootArg) || !isText(inputArg) || !isText(outArg)) throw Error(USAGE);
  const root = resolve(rootArg);
  const inputFile = resolve(inputArg);
  const out = resolve(outArg);
  const ids = await listAdapterIds(root);
  if (existsSync(out)) throw Error(`输出目录已存在，拒绝覆盖：${out}`);
  const rel = relative(root, out);
  if (!rel || (!rel.startsWith('..') && !isAbsolute(rel))) {
    throw Error('输出目录不能位于旧工作区内，避免覆盖或污染旧包');
  }
  const records = await readInput(inputFile, new Set(ids));
  const ordered = [...records.values()].sort((a, b) => a.adapterId.localeCompare(b.adapterId));
  await mkdir(dirname(out), { recursive: true });
  const scratch = await mkdtemp(join(dirname(out), `.${basename(out)}.tmp-`));
  try {
    const applied = [];
    for (const record of ordered) applied.push(await applyOne(root, record, scratch));
    await rename(scratch, out);
    return {
      mode: 'apply',
      adapters: applied.length,
      out,
      applied: applied.map(item => ({
        ...item,
        delivery: join(out, item.adapterId, 'delivery'),
        report: join(out, item.adapterId, 'report.json'),
      })),
    };
  } catch (error) {
    await rm(scratch, { recursive: true, force: true });
    throw error;
  }
}

async function main(argv) {
  const [command, ...rest] = argv;
  if (!command || command === '--help' || command === '-h') {
    console.log(USAGE);
    return;
  }
  if (command === 'extract') {
    const { values, positionals } = parseArgs({
      args: rest,
      allowPositionals: true,
      options: { out: { type: 'string' }, help: { type: 'boolean' } },
    });
    if (values.help) return console.log(USAGE);
    if (positionals.length !== 1 || !values.out) throw Error(USAGE);
    const result = await extractWorkspace(positionals[0], values.out);
    console.log(JSON.stringify(result));
    return;
  }
  if (command === 'apply') {
    const { values, positionals } = parseArgs({
      args: rest,
      allowPositionals: true,
      options: { input: { type: 'string' }, out: { type: 'string' }, help: { type: 'boolean' } },
    });
    if (values.help) return console.log(USAGE);
    if (positionals.length !== 1 || !values.input || !values.out) throw Error(USAGE);
    const result = await applyWorkspace(positionals[0], values.input, values.out);
    console.log(JSON.stringify(result));
    return;
  }
  throw Error(USAGE);
}

if (import.meta.main) {
  main(process.argv.slice(2)).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
