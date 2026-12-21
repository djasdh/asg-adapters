/** ASG Adapter Repository Protocol V1 元数据与摘要工具（可信工厂代码，不加载适配器入口）。 */

import { createHash } from 'node:crypto';

export const GATEWAY_MIN = '0.7.0';
export const INSTALL_FILES = ['asg-extension.json', 'index.mjs', 'gateway.yaml'];
export const OPTIONAL_FILES = ['README.md', 'verification.json', 'generation.json'];
export const PACKAGE_FILES = [...INSTALL_FILES, 'adapter.json', ...OPTIONAL_FILES];
export const STATUSES = ['passed', 'partial', 'failed', 'untested'];
export const VERSION_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
export const SHA256_RE = /^[0-9a-f]{64}$/;
export const ENV_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

const ID_RE = /^[a-z0-9][a-z0-9._-]{1,62}[a-z0-9]$/;

export function sha256Hex(value) {
  return createHash('sha256').update(value).digest('hex');
}

export function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isPlainString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

export function isValidAdapterId(id) {
  return typeof id === 'string' && ID_RE.test(id) && !['web', 'file'].includes(id);
}

export function uniqueSorted(values) {
  return [...new Set(values)].sort();
}

export function normalizeRequires(requires) {
  const list = (value) => (Array.isArray(value) ? value.filter(isPlainString).map((item) => item.trim()) : []);
  return {
    commands: uniqueSorted(list(requires?.commands)),
    credentials: uniqueSorted(list(requires?.credentials)),
  };
}

function envPlaceholderName(value) {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed.startsWith('env:')) return undefined;
  const name = trimmed.slice('env:'.length).trim();
  return name.length > 0 ? name : undefined;
}

function envPlaceholderNames(record) {
  if (!isPlainObject(record)) return [];
  return Object.values(record).map(envPlaceholderName).filter((name) => name !== undefined);
}

function transportRequirements(transport) {
  if (!isPlainObject(transport)) return { commands: [], credentials: [] };
  if (transport.type === 'http') return { commands: [], credentials: envPlaceholderNames(transport.headers) };
  if (transport.type !== 'stdio') return { commands: [], credentials: [] };
  const commands = isPlainString(transport.command) ? [transport.command.trim()] : [];
  return { commands, credentials: envPlaceholderNames(transport.env) };
}

/** 从已通过结构校验的私有 gateway.yaml 派生 requires；只导出名称，不携带值。 */
export function deriveRequires(config) {
  const commands = [];
  const credentials = [];
  const sources = isPlainObject(config?.search?.sources) ? config.search.sources : {};
  for (const source of Object.values(sources)) {
    const needed = transportRequirements(source?.transport);
    commands.push(...needed.commands);
    credentials.push(...needed.credentials);
  }
  return normalizeRequires({ commands, credentials });
}

function hashInstallFiles(files) {
  const hashes = {};
  for (const name of INSTALL_FILES) {
    const bytes = files?.[name];
    if (bytes === undefined || bytes === null) throw Error(`缺少安装文件：${name}`);
    hashes[name] = sha256Hex(Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes));
  }
  return hashes;
}

function finishAdapter(adapter) {
  const text = `${JSON.stringify(adapter, null, 2)}\n`;
  const bytes = Buffer.from(text, 'utf8');
  return { adapter, text, bytes, packageSha256: sha256Hex(bytes) };
}

function adapterObject(id, version, requires, fileHashes, gatewayMin) {
  return {
    schema_version: 1,
    id,
    version,
    kind: 'extension',
    gateway_min: gatewayMin,
    requires,
    files: fileHashes,
  };
}

export function buildAdapterJson({ id, version, requires, files, gatewayMin = GATEWAY_MIN }) {
  const adapter = adapterObject(
    id,
    version,
    normalizeRequires(requires),
    hashInstallFiles(files),
    gatewayMin,
  );
  return finishAdapter(adapter);
}

export function buildAdapterJsonFromHashes({ id, version, requires, fileHashes, gatewayMin = GATEWAY_MIN }) {
  const adapter = adapterObject(id, version, normalizeRequires(requires), { ...fileHashes }, gatewayMin);
  return finishAdapter(adapter);
}

function checkAdapterKind(adapter, errors) {
  if (adapter.schema_version !== 1) errors.push('adapter.json schema_version 必须为 1');
  if (adapter.kind !== 'extension') errors.push('adapter.json kind 必须为 extension');
}

function checkAdapterIdentity(adapter, errors) {
  checkAdapterKind(adapter, errors);
  if (!isValidAdapterId(adapter.id)) errors.push('adapter.json id 非法');
  if (typeof adapter.version !== 'string' || !VERSION_RE.test(adapter.version)) {
    errors.push('adapter.json version 非法');
  }
  if (typeof adapter.gateway_min !== 'string' || !VERSION_RE.test(adapter.gateway_min)) {
    errors.push('adapter.json gateway_min 非法');
  }
}

function checkRequiresList(list, key, errors) {
  const valid = Array.isArray(list) && list.every((item) => isPlainString(item) && item.trim() === item);
  if (!valid) {
    errors.push(`adapter.json requires.${key} 必须是非空字符串数组`);
    return;
  }
  if (new Set(list).size !== list.length) errors.push(`adapter.json requires.${key} 不允许重复`);
}

function checkAdapterRequires(requires, errors) {
  const keys = isPlainObject(requires) ? Object.keys(requires) : [];
  if (!isPlainObject(requires) || keys.some((key) => !['commands', 'credentials'].includes(key))) {
    errors.push('adapter.json requires 必须只含 commands 与 credentials');
    return;
  }
  checkRequiresList(requires.commands, 'commands', errors);
  checkRequiresList(requires.credentials, 'credentials', errors);
}

function checkAdapterFiles(files, errors) {
  if (!isPlainObject(files)) {
    errors.push('adapter.json files 必须是对象');
    return;
  }
  const names = Object.keys(files);
  if (names.length !== INSTALL_FILES.length || INSTALL_FILES.some((name) => !names.includes(name))) {
    errors.push('adapter.json files 必须且只能包含三个安装文件');
  }
  for (const name of INSTALL_FILES) {
    if (typeof files[name] !== 'string' || !SHA256_RE.test(files[name])) {
      errors.push(`adapter.json files.${name} 必须是 64 位小写 SHA-256`);
    }
  }
}

function checkExpectedIdentity(adapter, expected, errors) {
  if (expected.id !== undefined && adapter.id !== expected.id) errors.push('adapter.json id 与目录不一致');
  if (expected.version !== undefined && adapter.version !== expected.version) {
    errors.push('adapter.json version 与 manifest 不一致');
  }
  if (expected.gatewayMin !== undefined && adapter.gateway_min !== expected.gatewayMin) {
    errors.push('adapter.json gateway_min 不符合生产端约束');
  }
}

function checkExpectedRequires(adapter, expected, errors) {
  if (expected.requires === undefined) return;
  const normalized = normalizeRequires(expected.requires);
  if (JSON.stringify(adapter.requires) !== JSON.stringify(normalized)) {
    errors.push('adapter.json requires 与 gateway.yaml 派生结果不一致');
  }
}

function checkExpectedFiles(adapter, expected, errors) {
  if (expected.files === undefined) return;
  for (const name of INSTALL_FILES) {
    if (adapter.files?.[name] !== expected.files[name]) {
      errors.push(`adapter.json files.${name} 与实际文件摘要不一致`);
    }
  }
}

function checkAdapterExpected(adapter, expected, errors) {
  checkExpectedIdentity(adapter, expected, errors);
  checkExpectedRequires(adapter, expected, errors);
  checkExpectedFiles(adapter, expected, errors);
}

function indexShaConflict(id, version, packageSha256, oldEntry) {
  if (oldEntry?.version !== version || !oldEntry.packageSha256) return undefined;
  if (oldEntry.packageSha256 === packageSha256) return undefined;
  return `${id}@${version} 索引摘要变化，拒绝覆盖`;
}

function adapterShaConflict(id, version, packageSha256, existing) {
  if (existing?.id !== id || existing.version !== version) return undefined;
  if (existing.sha === packageSha256) return undefined;
  return `${id}@${version} adapter.json 摘要变化，拒绝覆盖`;
}

export function versionConflicts(id, version, packageSha256, oldEntry, existing) {
  return [
    indexShaConflict(id, version, packageSha256, oldEntry),
    adapterShaConflict(id, version, packageSha256, existing),
  ].filter((item) => item !== undefined);
}

/** 校验 adapter.json 的字段形状；返回错误说明数组。 */
export function validateAdapterShape(adapter, expected = {}) {
  if (!isPlainObject(adapter)) return ['adapter.json 必须是对象'];
  const errors = [];
  const keys = Object.keys(adapter);
  const expectedKeys = ['schema_version', 'id', 'version', 'kind', 'gateway_min', 'requires', 'files'];
  if (keys.length !== expectedKeys.length || expectedKeys.some((key) => !keys.includes(key))) {
    errors.push('adapter.json 字段集合必须为固定七项');
  }
  checkAdapterIdentity(adapter, errors);
  checkAdapterRequires(adapter.requires, errors);
  checkAdapterFiles(adapter.files, errors);
  if (errors.length === 0) checkAdapterExpected(adapter, expected, errors);
  return errors;
}

export function normalizePlatforms(value) {
  if (!Array.isArray(value)) return [];
  return value.filter((item) => typeof item === 'string' && item.trim().length > 0);
}

export function normalizeStatus(value, fallback = 'untested') {
  return STATUSES.includes(value) ? value : fallback;
}

function normalizeAliases(value) {
  if (!Array.isArray(value)) return undefined;
  const clean = [...new Set(value.filter(isPlainString).map((item) => item.trim()))];
  return clean.length > 0 ? clean : undefined;
}

function normalizeObjects(value) {
  if (!Array.isArray(value)) return [];
  return value.filter((item) => isPlainString(item));
}

function addOptionalText(target, key, value) {
  if (!isPlainString(value)) return;
  target[key] = value.trim();
}

export function buildIndexEntry(input) {
  const entry = {
    adapterId: input.adapterId,
    platforms: normalizePlatforms(input.platforms),
  };
  addOptionalText(entry, 'domain', input.domain);
  addOptionalText(entry, 'repo', input.repo);
  addOptionalText(entry, 'url', input.url);
  entry.objects = normalizeObjects(input.objects);
  entry.status = normalizeStatus(input.status);
  entry.version = input.version;
  entry.name = input.name;
  addOptionalText(entry, 'description', input.description);
  const aliases = normalizeAliases(input.aliases);
  if (aliases !== undefined) entry.aliases = aliases;
  entry.gatewayMin = input.gatewayMin ?? GATEWAY_MIN;
  entry.packageSha256 = input.packageSha256;
  entry.requires = normalizeRequires(input.requires);
  entry.capabilities = input.capabilities;
  return entry;
}

export function repositoryJson() {
  return {
    schema_version: 1,
    name: 'ASG Adapters Official',
    description: 'Agent Search Gateway 官方适配器静态仓库',
    catalog: 'catalog/index.json',
  };
}

export function writeIfChanged(fs, path, text) {
  try {
    if (fs.readFileSync(path, 'utf8') === text) return false;
  } catch {
    /* 文件不存在时直接写入 */
  }
  fs.writeFileSync(path, text, 'utf8');
  return true;
}

export function jsonText(value) {
  return `${JSON.stringify(value, null, 2)}\n`;
}

export function sortCatalogEntries(entries) {
  return [...entries].sort((a, b) => (a.adapterId < b.adapterId ? -1 : a.adapterId > b.adapterId ? 1 : 0));
}

export function catalogIndexText(entries) {
  return jsonText(sortCatalogEntries(entries));
}

function catalogReadmeLine(entry) {
  const domain = entry.domain ?? '';
  return `- [${entry.adapterId}](../adapters/${entry.adapterId}/) · ${domain} · ${entry.status} · ${entry.objects.join('、')}`;
}

export function catalogReadmeText(entries) {
  const sorted = sortCatalogEntries(entries);
  const lines = sorted.map(catalogReadmeLine);
  return `# 已生成 ${sorted.length} 个适配器\n\n${lines.join('\n')}\n`;
}

export function repositoryJsonText() {
  return jsonText(repositoryJson());
}
