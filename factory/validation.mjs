/** 生产端 V1 包结构校验：正式网关 manifest/loader/settings/能力目录 + 隔离运行。 */

import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml } from 'yaml';
import {
  GATEWAY_MIN,
  INSTALL_FILES,
  PACKAGE_FILES,
  buildAdapterJson,
  deriveRequires,
  isPlainObject,
  isPlainString,
  isValidAdapterId,
  normalizeRequires,
  validateAdapterShape,
} from './repository.mjs';
import { scanEntrySource } from './entry-scan.mjs';

const FACTORY_DIR = dirname(fileURLToPath(import.meta.url));
const SOURCE_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const UNSAFE_KEYS = new Set(['__proto__', 'prototype', 'constructor']);
const ALLOWED_SOURCE_KEYS = new Set(['type', 'adapter_only', 'transport', 'tool', 'timeout_ms']);
const CHILD_TIMEOUT_MS = 20_000;

function failure(code, message) {
  return { code, message };
}

export function supportsIsolatedValidation() {
  return (
    process.allowedNodeEnvironmentFlags.has('--permission') &&
    process.allowedNodeEnvironmentFlags.has('--allow-net')
  );
}

export function gatewayRootCandidates(explicit) {
  return [explicit, process.env.ASG_GATEWAY_ROOT, process.env.ASG_ROOT]
    .filter((item) => typeof item === 'string' && item.trim().length > 0)
    .map((item) => resolve(item.trim()));
}

function isGatewayRoot(candidate) {
  return (
    existsSync(join(candidate, 'dist', 'extensions', 'loader.js')) &&
    existsSync(join(candidate, 'dist', 'extensions', 'manifest.js')) &&
    existsSync(join(candidate, 'dist', 'settings', 'schema.js')) &&
    existsSync(join(candidate, 'dist', 'capabilities', 'tool.js')) &&
    existsSync(join(candidate, 'node_modules'))
  );
}

export function findGatewayRoot(explicit) {
  for (const candidate of gatewayRootCandidates(explicit)) {
    if (isGatewayRoot(candidate)) return realpathSync(candidate);
  }
  const error = new Error(
    '未找到可用的正式 ASG 网关 dist（请设置 ASG_GATEWAY_ROOT 或 ASG_ROOT，而非依赖个人目录）',
  );
  error.code = 'GATEWAY_ROOT_MISSING';
  throw error;
}

function tempBase() {
  if (process.env.ASG_VERIFY_TMP?.trim()) return process.env.ASG_VERIFY_TMP.trim();
  return existsSync('/tmp/opencode') ? '/tmp/opencode' : tmpdir();
}

function copyGatewayRuntime(gatewayRoot, sandbox) {
  cpSync(join(gatewayRoot, 'dist'), join(sandbox, 'dist'), { recursive: true });
  const scriptsDir = join(gatewayRoot, 'scripts');
  if (existsSync(scriptsDir)) cpSync(scriptsDir, join(sandbox, 'scripts'), { recursive: true });
  const pkgFile = join(gatewayRoot, 'package.json');
  if (existsSync(pkgFile)) cpSync(pkgFile, join(sandbox, 'package.json'));
  const nodeModules = realpathSync(join(gatewayRoot, 'node_modules'));
  symlinkSync(nodeModules, join(sandbox, 'node_modules'), 'dir');
  cpSync(join(FACTORY_DIR, 'isolated-probe.mjs'), join(sandbox, 'probe.mjs'));
  return nodeModules;
}

export function createValidationContext(options = {}) {
  if (!supportsIsolatedValidation()) {
    const error = new Error(
      '当前 Node 不支持 --permission 网络限制（需要支持 --allow-net 的 Node 26+；Node 24 的权限模型不限制网络）',
    );
    error.code = 'ISOLATION_UNAVAILABLE';
    throw error;
  }
  const gatewayRoot = findGatewayRoot(options.gatewayRoot);
  const baseDir = tempBase();
  mkdirSync(baseDir, { recursive: true });
  const base = mkdtempSync(join(baseDir, 'asg-check-'));
  const sandbox = join(base, 'sandbox');
  mkdirSync(sandbox, { recursive: true });
  const nodeModules = copyGatewayRuntime(gatewayRoot, sandbox);
  return {
    gatewayRoot,
    base,
    sandbox,
    nodeModules,
    cleanup() {
      rmSync(base, { recursive: true, force: true, maxRetries: 3 });
    },
  };
}

function checkPackageDirectory(dir) {
  let stat;
  try {
    stat = lstatSync(dir);
  } catch {
    return failure('LAYOUT_INVALID', '适配器目录不存在');
  }
  if (stat.isSymbolicLink() || !stat.isDirectory()) {
    return failure('LAYOUT_INVALID', '适配器路径必须是普通目录，不能是符号链接');
  }
  return null;
}

function inspectDirectoryEntry(dir, name, allowed) {
  if (!allowed.has(name)) {
    return failure('LAYOUT_INVALID', `包目录包含未声明文件或子目录：${name}`);
  }
  let stat;
  try {
    stat = lstatSync(join(dir, name));
  } catch {
    return failure('LAYOUT_INVALID', `无法读取文件：${name}`);
  }
  if (stat.isSymbolicLink() || !stat.isFile()) {
    return failure('LAYOUT_INVALID', `禁止符号链接或非普通文件：${name}`);
  }
  return null;
}

function layoutErrors(dir) {
  const badDir = checkPackageDirectory(dir);
  if (badDir) return [badDir];
  let names;
  try {
    names = readdirSync(dir);
  } catch {
    return [failure('LAYOUT_INVALID', '无法读取适配器目录')];
  }
  const allowed = new Set(PACKAGE_FILES);
  const seen = new Set();
  const errors = [];
  for (const name of names) {
    const error = inspectDirectoryEntry(dir, name, allowed);
    if (error) errors.push(error);
    else seen.add(name);
  }
  for (const name of INSTALL_FILES) {
    if (!seen.has(name)) errors.push(failure('LAYOUT_INVALID', `缺少安装文件：${name}`));
  }
  return errors;
}

function gatewayTopErrors(config) {
  const errors = [];
  const topKeys = Object.keys(config);
  if (topKeys.length === 0) errors.push('gateway.yaml 不能为空映射');
  for (const key of topKeys) {
    if (key !== 'search' && key !== 'extensions') {
      errors.push(`gateway.yaml 不允许顶层字段 ${key}`);
    }
  }
  return errors;
}

function validateGatewaySourceKeys(sourceId, source, errors) {
  for (const key of Object.keys(source)) {
    if (!ALLOWED_SOURCE_KEYS.has(key)) errors.push(`search.sources.${sourceId} 不允许字段 ${key}`);
  }
}

function validateGatewaySourceFields(sourceId, source, errors) {
  if (source.type !== 'mcp') errors.push(`search.sources.${sourceId}.type 必须为 mcp`);
  if (source.adapter_only !== true) errors.push(`search.sources.${sourceId}.adapter_only 必须为 true`);
  if (!isPlainString(source.tool)) errors.push(`search.sources.${sourceId}.tool 不能为空`);
}

function validateGatewaySource(sourceId, source, errors) {
  if (!SOURCE_NAME_RE.test(sourceId) || UNSAFE_KEYS.has(sourceId)) {
    errors.push(`search.sources 键名非法：${sourceId}`);
    return;
  }
  if (!isPlainObject(source)) {
    errors.push(`search.sources.${sourceId} 必须是对象`);
    return;
  }
  validateGatewaySourceKeys(sourceId, source, errors);
  validateGatewaySourceFields(sourceId, source, errors);
}

function validateGatewaySearch(search, errors) {
  if (!isPlainObject(search)) {
    errors.push('缺少 search.sources');
    return;
  }
  for (const key of Object.keys(search)) {
    if (key !== 'sources') errors.push(`search 只允许 sources，收到 ${key}`);
  }
  if (!isPlainObject(search.sources) || Object.keys(search.sources).length === 0) {
    errors.push('search.sources 必须是非空映射');
    return;
  }
  for (const [sourceId, source] of Object.entries(search.sources)) {
    validateGatewaySource(sourceId, source, errors);
  }
}

function validateMcpListShape(list, errors) {
  if (!Array.isArray(list) || list.length === 0) {
    errors.push('mcp_sources 必须是非空数组');
    return false;
  }
  if (list.some((item) => !isPlainString(item))) errors.push('mcp_sources 元素必须是非空字符串');
  if (new Set(list).size !== list.length) errors.push('mcp_sources 不能包含重复项');
  return true;
}

function validateMcpReferences(list, sources, errors) {
  const available = isPlainObject(sources) ? sources : {};
  for (const sourceId of list) {
    if (!Object.hasOwn(available, sourceId)) {
      errors.push(`mcp_sources 引用了不存在的来源：${sourceId}`);
    }
  }
}

function validateMcpSources(list, sources, errors) {
  if (validateMcpListShape(list, errors)) validateMcpReferences(list, sources, errors);
}

function validateGatewayEntry(entry, sources, id, errors) {
  if (!isPlainObject(entry)) {
    errors.push(`缺少 extensions.${id} 配置`);
    return;
  }
  for (const key of Object.keys(entry)) {
    if (key !== 'mcp_sources') errors.push(`extensions.${id} 不允许字段 ${key}`);
  }
  validateMcpSources(entry.mcp_sources, sources, errors);
}

function validateGatewayExtensions(extensions, sources, id, errors) {
  if (!isPlainObject(extensions)) {
    errors.push('缺少 extensions.<adapterId>.mcp_sources');
    return;
  }
  const keys = Object.keys(extensions);
  if (keys.length !== 1 || keys[0] !== id) errors.push(`extensions 只允许键 ${id}`);
  validateGatewayEntry(extensions[id], sources, id, errors);
}

function validatePrivateGateway(config, id) {
  if (!isPlainObject(config)) return [failure('GATEWAY_CONFIG_INVALID', 'gateway.yaml 必须是非空映射')];
  const messages = gatewayTopErrors(config);
  validateGatewaySearch(config.search, messages);
  validateGatewayExtensions(config.extensions, config.search?.sources, id, messages);
  return messages.map((message) => failure('GATEWAY_CONFIG_INVALID', message));
}

function validateSearchCapability(record, errors) {
  const { capability } = record;
  if (!isPlainString(capability.category)) errors.push('search 能力缺少 category');
  if (typeof capability.requiresQuery !== 'boolean') errors.push('search 能力缺少 requiresQuery');
}

function validateObjectCapability(record, id, errors) {
  const { capability } = record;
  if (record.sourceId !== id) errors.push('object 能力 sourceId 必须等于 adapterId');
  if (!isPlainString(capability.type)) errors.push('object 能力缺少 type');
  if (typeof capability.searchable !== 'boolean') errors.push('object 能力缺少 searchable');
}

function validateFetchCapability(record, errors) {
  if (!isPlainString(record.capability.name)) errors.push('fetch 能力缺少 name');
}

const CAPABILITY_TOOLS = new Set(['search', 'object', 'fetch']);

function capabilityFieldErrors(tool, record, id) {
  const errors = [];
  if (tool === 'search') validateSearchCapability(record, errors);
  if (tool === 'object') validateObjectCapability(record, id, errors);
  if (tool === 'fetch') validateFetchCapability(record, errors);
  return errors;
}

function validateCapabilityShape(record, id) {
  if (!isPlainObject(record)) return [failure('CAPABILITIES_INVALID', '能力记录必须是对象')];
  const { tool, sourceId, capability } = record;
  if (!CAPABILITY_TOOLS.has(tool)) {
    return [failure('CAPABILITIES_INVALID', `未知能力工具：${String(tool)}`)];
  }
  const errors = [];
  if (!isPlainString(sourceId)) errors.push('能力 sourceId 不能为空');
  if (!isPlainObject(capability)) {
    return [failure('CAPABILITIES_INVALID', '能力 capability 必须是对象')];
  }
  errors.push(...capabilityFieldErrors(tool, record, id));
  return errors.map((message) => failure('CAPABILITIES_INVALID', message));
}

function scanEntryBytes(entryBytes) {
  return scanEntrySource(entryBytes.toString('utf8')).violations.map((item) =>
    failure(
      'ENTRY_SINGLE_FILE',
      `${item.code}: ${item.message}${item.specifier ? ` (${item.specifier})` : ''}`,
    ),
  );
}

function parseGatewayBytes(gatewayBytes) {
  try {
    return { config: parseYaml(gatewayBytes.toString('utf8')) };
  } catch (error) {
    return { error: failure('GATEWAY_CONFIG_INVALID', `gateway.yaml 不是合法 YAML：${error?.message ?? error}`) };
  }
}

function readRequiredBytes(dir, id) {
  try {
    return {
      manifestBytes: readFileSync(join(dir, 'asg-extension.json')),
      entryBytes: readFileSync(join(dir, 'index.mjs')),
      gatewayBytes: readFileSync(join(dir, 'gateway.yaml')),
    };
  } catch {
    return { errorCode: 'LAYOUT_INVALID', message: '无法读取必选安装文件', dir, id };
  }
}

function readExistingAdapter(dir, options) {
  const adapterPath = join(dir, 'adapter.json');
  if (options.validateExistingAdapter === false || !existsSync(adapterPath)) return {};
  try {
    return { existingAdapterText: readFileSync(adapterPath, 'utf8') };
  } catch {
    return { adapterError: failure('ADAPTER_JSON_INVALID', '无法读取 adapter.json') };
  }
}

function preflightErrors(dir, id, options) {
  if (!isValidAdapterId(id)) return [failure('ID_INVALID', `adapterId 不符合网关 V2 ID 规则：${id}`)];
  return layoutErrors(dir);
}

function preflightPackage(dir, id, options = {}) {
  const errors = preflightErrors(dir, id, options);
  if (errors.length > 0) return { id, dir, errors };
  const bytes = readRequiredBytes(dir, id);
  if (bytes.errorCode) return { id, dir, errors: [failure(bytes.errorCode, bytes.message)] };
  errors.push(...scanEntryBytes(bytes.entryBytes));
  const gateway = parseGatewayBytes(bytes.gatewayBytes);
  if (gateway.error) errors.push(gateway.error);
  if (gateway.config !== undefined) errors.push(...validatePrivateGateway(gateway.config, id));
  const existing = readExistingAdapter(dir, options);
  if (existing.adapterError) errors.push(existing.adapterError);
  return {
    id,
    dir,
    errors,
    ...bytes,
    gatewayConfig: gateway.config,
    existingAdapterText: existing.existingAdapterText,
  };
}

function stagePackage(context, preflight) {
  const stageRoot = mkdtempSync(join(context.base, 'stage-'));
  writeFileSync(join(stageRoot, 'package.json'), '{"type":"module"}\n');
  const extDir = join(stageRoot, 'data', 'extensions', preflight.id);
  mkdirSync(extDir, { recursive: true });
  writeFileSync(join(extDir, 'asg-extension.json'), preflight.manifestBytes);
  writeFileSync(join(extDir, 'index.mjs'), preflight.entryBytes);
  return stageRoot;
}

function probeArgs(context, stageRoot, preflight) {
  return [
    '--permission',
    `--allow-fs-read=${context.sandbox}`,
    `--allow-fs-read=${context.nodeModules}`,
    `--allow-fs-read=${stageRoot}`,
    join(context.sandbox, 'probe.mjs'),
    context.sandbox,
    stageRoot,
    preflight.id,
    JSON.stringify(preflight.gatewayConfig ?? {}),
    preflight.gatewayBytes.toString('utf8'),
  ];
}

function probeFailure(code, message) {
  return { ok: false, errors: [failure(code, message)] };
}

function probeOutputText(result) {
  return Buffer.isBuffer(result.output?.[3])
    ? result.output[3].toString('utf8')
    : String(result.output?.[3] ?? '');
}

function parseProbeRaw(raw) {
  if (!raw.trim()) return probeFailure('EXECUTION_ISOLATION_FAILED', '隔离探针未返回结构化结果');
  try {
    const parsed = JSON.parse(raw);
    return isPlainObject(parsed)
      ? parsed
      : probeFailure('EXECUTION_ISOLATION_FAILED', '隔离探针输出不是对象');
  } catch {
    return probeFailure('EXECUTION_ISOLATION_FAILED', '隔离探针输出不是合法 JSON');
  }
}

function checkProbeStatus(result) {
  if (result.error) return `隔离探针执行失败：${result.error.code ?? result.error.message ?? 'unknown'}`;
  if (result.signal || result.status !== 0) {
    return `隔离探针异常退出：status=${result.status} signal=${result.signal ?? ''}`;
  }
  return null;
}

function parseProbeOutput(result) {
  const message = checkProbeStatus(result);
  if (message) return probeFailure('EXECUTION_ISOLATION_FAILED', message);
  return parseProbeRaw(probeOutputText(result));
}

function runProbeSync(context, stageRoot, preflight) {
  return parseProbeOutput(
    spawnSync(process.execPath, probeArgs(context, stageRoot, preflight), {
      stdio: ['ignore', 'ignore', 'ignore', 'pipe'],
      timeout: CHILD_TIMEOUT_MS,
      env: { NODE_NO_WARNINGS: '1' },
      cwd: stageRoot,
    }),
  );
}

function asyncProbeResult(parsed) {
  return parsed;
}

function runProbeAsync(context, stageRoot, preflight) {
  return new Promise((resolvePromise) => {
    const child = spawn(process.execPath, probeArgs(context, stageRoot, preflight), {
      stdio: ['ignore', 'ignore', 'ignore', 'pipe'],
      env: { NODE_NO_WARNINGS: '1' },
      cwd: stageRoot,
    });
    const chunks = [];
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      resolvePromise(value);
    };
    const timer = setTimeout(() => child.kill('SIGKILL'), CHILD_TIMEOUT_MS);
    child.stdio[3].on('data', (chunk) => chunks.push(chunk));
    child.on('error', (error) => {
      clearTimeout(timer);
      finish(probeFailure('EXECUTION_ISOLATION_FAILED', `隔离探针启动失败：${error.code ?? error.message}`));
    });
    child.on('close', (status, signal) => {
      clearTimeout(timer);
      if (signal || status !== 0) {
        finish(
          probeFailure(
            'EXECUTION_ISOLATION_FAILED',
            `隔离探针异常退出：status=${status} signal=${signal ?? ''}`,
          ),
        );
        return;
      }
      finish(asyncProbeResult(parseProbeRaw(Buffer.concat(chunks).toString('utf8'))));
    });
  });
}

function mergeProbeErrors(errors, probe) {
  if (!Array.isArray(probe?.errors)) return;
  for (const item of probe.errors) {
    if (isPlainObject(item)) {
      errors.push(failure(isPlainString(item.code) ? item.code : 'PROBE_ERROR', String(item.message ?? '')));
    }
  }
}

function combineCapabilities(probe) {
  const caps = probe.capabilities ?? {};
  const parts = [caps.objects, caps.search, caps.fetch];
  return parts.flatMap((part) => (Array.isArray(part) ? part : []));
}

function validateCapabilityList(capabilities, id) {
  return capabilities.flatMap((record) => validateCapabilityShape(record, id));
}

function validateExistingAdapter(preflight, requires, expectedAdapter, errors) {
  if (preflight.existingAdapterText === undefined) return;
  let existing;
  try {
    existing = JSON.parse(preflight.existingAdapterText);
  } catch {
    errors.push(failure('ADAPTER_JSON_INVALID', 'adapter.json 不是合法 JSON 对象'));
    return;
  }
  const shapeErrors = validateAdapterShape(existing, {
    id: preflight.id,
    version: expectedAdapter.adapter.version,
    gatewayMin: GATEWAY_MIN,
    requires,
    files: expectedAdapter.adapter.files,
  });
  for (const message of shapeErrors) errors.push(failure('ADAPTER_JSON_INVALID', message));
  if (shapeErrors.length === 0 && preflight.existingAdapterText !== expectedAdapter.text) {
    errors.push(failure('ADAPTER_JSON_INVALID', 'adapter.json 原始字节不是稳定规范格式'));
  }
}

function finishFailure(preflight, probe) {
  const errors = [...preflight.errors];
  mergeProbeErrors(errors, probe);
  return { ok: false, adapterId: preflight.id, errors };
}

function buildValidatedResult(preflight, probe, requires) {
  const capabilities = combineCapabilities(probe);
  const errors = validateCapabilityList(capabilities, preflight.id);
  if (capabilities.length === 0) errors.push(failure('CAPABILITIES_EMPTY', 'capabilities 不能为空'));
  const files = {};
  for (const name of INSTALL_FILES) {
    if (name === 'asg-extension.json') files[name] = preflight.manifestBytes;
    else if (name === 'index.mjs') files[name] = preflight.entryBytes;
    else files[name] = preflight.gatewayBytes;
  }
  const expectedAdapter = buildAdapterJson({
    id: preflight.id,
    version: probe.manifest.version,
    requires,
    files,
    gatewayMin: GATEWAY_MIN,
  });
  validateExistingAdapter(preflight, requires, expectedAdapter, errors);
  if (errors.length > 0) {
    return { ok: false, adapterId: preflight.id, errors };
  }
  return {
    ok: true,
    adapterId: preflight.id,
    manifest: probe.manifest,
    requires,
    capabilities,
    gatewayMin: GATEWAY_MIN,
    files: expectedAdapter.adapter.files,
    adapter: expectedAdapter.adapter,
    adapterText: expectedAdapter.text,
    packageSha256: expectedAdapter.packageSha256,
  };
}

function finishValidation(preflight, probe) {
  if (probe?.ok !== true) return finishFailure(preflight, probe);
  const manifest = probe.manifest;
  if (!isPlainObject(manifest) || manifest.id !== preflight.id) {
    return {
      ok: false,
      adapterId: preflight.id,
      errors: [...preflight.errors, failure('MANIFEST_INVALID', '正式网关解析的 manifest 身份不符')],
    };
  }
  const requires = isPlainObject(probe.requirements)
    ? normalizeRequires(probe.requirements)
    : deriveRequires(preflight.gatewayConfig);
  return buildValidatedResult(preflight, probe, requires);
}

function earlyResult(preflight) {
  if (!Array.isArray(preflight.errors) || preflight.errors.length === 0) return null;
  return { ok: false, adapterId: preflight.id, errors: preflight.errors };
}

export function validatePackage(dir, id, options = {}) {
  const preflight = preflightPackage(dir, id, options);
  const early = earlyResult(preflight);
  if (early) return early;
  const ownContext = !options.context;
  const context = options.context ?? createValidationContext({ gatewayRoot: options.gatewayRoot });
  let stageRoot;
  try {
    stageRoot = stagePackage(context, preflight);
    return finishValidation(preflight, runProbeSync(context, stageRoot, preflight));
  } finally {
    if (stageRoot) rmSync(stageRoot, { recursive: true, force: true, maxRetries: 3 });
    if (ownContext) context.cleanup();
  }
}

export async function validatePackageAsync(dir, id, options = {}) {
  const preflight = preflightPackage(dir, id, options);
  const early = earlyResult(preflight);
  if (early) return early;
  const ownContext = !options.context;
  const context = options.context ?? createValidationContext({ gatewayRoot: options.gatewayRoot });
  let stageRoot;
  try {
    stageRoot = stagePackage(context, preflight);
    return finishValidation(preflight, await runProbeAsync(context, stageRoot, preflight));
  } finally {
    if (stageRoot) rmSync(stageRoot, { recursive: true, force: true, maxRetries: 3 });
    if (ownContext) context.cleanup();
  }
}

export { validatePrivateGateway };
