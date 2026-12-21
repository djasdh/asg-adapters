#!/usr/bin/env node
/** 扫描 `adapters/`，用正式 ASG 网关校验并重建 V1 静态仓库元数据。 */

import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import {
  buildIndexEntry,
  catalogIndexText,
  catalogReadmeText,
  isPlainObject,
  repositoryJsonText,
  versionConflicts,
  sha256Hex,
  writeIfChanged,
} from './repository.mjs';
import { evaluateVerification } from './verification-identity.mjs';
import { createValidationContext, validatePackageAsync } from './validation.mjs';

const REPORT_FILE = 'catalog/incompatible.json';
const FS = { readFileSync, writeFileSync };
const INFRA_CODES = new Set([
  'EXECUTION_ISOLATION_FAILED',
  'ISOLATION_UNAVAILABLE',
  'GATEWAY_ROOT_MISSING',
  'PROBE_EXCEPTION',
  'UNHANDLED_EXCEPTION',
  'UNHANDLED_REJECTION',
]);

function safeJson(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return undefined;
  }
}

function readOldEntries(root) {
  const file = join(root, 'catalog', 'index.json');
  if (!existsSync(file)) return new Map();
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    throw Error('catalog/index.json 损坏，拒绝重建');
  }
  if (!Array.isArray(parsed)) throw Error('catalog/index.json 不是数组，拒绝重建');
  const map = new Map();
  for (const entry of parsed) {
    if (!isPlainObject(entry) || typeof entry.adapterId !== 'string') {
      throw Error('catalog/index.json 条目损坏，拒绝重建');
    }
    map.set(entry.adapterId, entry);
  }
  return map;
}

function listAdapterIds(root) {
  const adaptersRoot = join(root, 'adapters');
  if (!existsSync(adaptersRoot)) return [];
  return readdirSync(adaptersRoot)
    .filter((name) => !name.startsWith('.'))
    .sort();
}

function verificationStatus(dir, result, oldEntry) {
  const report = safeJson(join(dir, 'verification.json'));
  const identity = {
    id: result.adapterId,
    version: result.manifest.version,
    packageSha256: result.packageSha256,
  };
  return evaluateVerification({
    identity,
    report: isPlainObject(report) ? report : undefined,
    oldEntry,
  }).status;
}

async function validateOne(root, id, context) {
  const dir = join(root, 'adapters', id);
  let stat;
  try {
    stat = lstatSync(dir);
  } catch {
    return { ok: false, adapterId: id, errors: [{ code: 'LAYOUT_INVALID', message: '适配器目录不存在' }] };
  }
  if (stat.isSymbolicLink() || !stat.isDirectory()) {
    return {
      ok: false,
      adapterId: id,
      errors: [{ code: 'LAYOUT_INVALID', message: '适配器路径必须是普通目录' }],
    };
  }
  return validatePackageAsync(dir, id, { context, validateExistingAdapter: false });
}

async function validateAll(root, context, ids, concurrency) {
  const results = new Map();
  let next = 0;
  const worker = async () => {
    while (next < ids.length) {
      const id = ids[next];
      next += 1;
      results.set(id, await validateOne(root, id, context));
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, concurrency) }, () => worker()));
  return results;
}

function existingAdapterInfo(dir) {
  const file = join(dir, 'adapter.json');
  if (!existsSync(file)) return undefined;
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return undefined;
  }
  if (!isPlainObject(parsed)) return undefined;
  return {
    id: parsed.id,
    version: parsed.version,
    sha: sha256Hex(readFileSync(file)),
  };
}

function conflictsFor(id, result, oldEntry, existing) {
  return versionConflicts(id, result.manifest.version, result.packageSha256, oldEntry, existing);
}

function diskFileHashes(dir) {
  const hashes = {};
  for (const name of ['asg-extension.json', 'index.mjs', 'gateway.yaml']) {
    hashes[name] = sha256Hex(readFileSync(join(dir, name)));
  }
  return hashes;
}

function sourceChanged(dir, result) {
  try {
    return JSON.stringify(diskFileHashes(dir)) !== JSON.stringify(result.files);
  } catch {
    return true;
  }
}

function entryFor(root, id, result, oldEntry) {
  const dir = join(root, 'adapters', id);
  return buildIndexEntry({
    adapterId: id,
    platforms: oldEntry.platforms,
    domain: oldEntry.domain,
    repo: oldEntry.repo,
    url: oldEntry.url,
    objects: result.manifest.objects,
    status: verificationStatus(dir, result, oldEntry),
    version: result.manifest.version,
    name: result.manifest.name,
    description: result.manifest.description ?? oldEntry.description,
    aliases: oldEntry.aliases,
    gatewayMin: result.gatewayMin,
    packageSha256: result.packageSha256,
    requires: result.requires,
    capabilities: result.capabilities,
  });
}

function adapterWriteFor(dir, result) {
  const file = join(dir, 'adapter.json');
  if (existsSync(file) && readFileSync(file, 'utf8') === result.adapterText) return undefined;
  return { path: file, text: result.adapterText };
}

function recordExclusion(id, result, excluded, reasonCounts) {
  const errors = Array.isArray(result?.errors) && result.errors.length > 0
    ? result.errors
    : [{ code: 'VALIDATION_FAILED', message: '未通过正式校验' }];
  excluded.push({ adapterId: id, reasons: errors });
  for (const code of new Set(errors.map((item) => item.code))) {
    reasonCounts.set(code, (reasonCounts.get(code) ?? 0) + 1);
  }
}

function recordValid(root, id, result, oldEntries, plan) {
  const dir = join(root, 'adapters', id);
  const oldEntry = oldEntries.get(id) ?? {};
  const existing = existingAdapterInfo(dir);
  plan.conflicts.push(...conflictsFor(id, result, oldEntry, existing));
  if (sourceChanged(dir, result)) {
    plan.conflicts.push(`${id} 校验后源文件发生变化，拒绝写入`);
  }
  plan.validResults.push({ id, result });
  plan.entries.push(entryFor(root, id, result, oldEntry));
  const write = adapterWriteFor(dir, result);
  if (write) plan.adapterWrites.push(write);
}

function collectPlan(root, ids, results, oldEntries) {
  const plan = {
    entries: [],
    excluded: [],
    validResults: [],
    adapterWrites: [],
    conflicts: [],
    reasonCounts: new Map(),
  };
  for (const id of ids) {
    const result = results.get(id);
    if (!result?.ok) recordExclusion(id, result, plan.excluded, plan.reasonCounts);
    else recordValid(root, id, result, oldEntries, plan);
  }
  return plan;
}

function isInfrastructureFailure(result) {
  const codes = (result?.errors ?? []).map((item) => item.code);
  return codes.length > 0 && codes.some((code) => INFRA_CODES.has(code));
}

function oldEntryInfrastructureFailure(id, results) {
  const result = results.get(id);
  return Boolean(result && !result.ok && isInfrastructureFailure(result));
}

function allInfrastructureFailure(ids, results) {
  return ids.length > 0 && ids.every((id) => isInfrastructureFailure(results.get(id)));
}

function assertInfrastructureSafe(ids, results, oldEntries, plan) {
  for (const id of oldEntries.keys()) {
    if (oldEntryInfrastructureFailure(id, results)) {
      throw Error(`适配器 ${id} 校验发生工具/探针系统性失败，拒绝写入并保留旧索引`);
    }
  }
  if (plan.validResults.length === 0 && oldEntries.size > 0) {
    throw Error('重建结果为空，拒绝清空已有索引（请检查网关、探针与包）');
  }
  if (plan.validResults.length === 0 && allInfrastructureFailure(ids, results)) {
    throw Error('校验工具/探针系统性失败，拒绝清空索引');
  }
}

function assertSourcesUnchanged(root, plan) {
  for (const { id, result } of plan.validResults) {
    if (sourceChanged(join(root, 'adapters', id), result)) {
      throw Error(`适配器 ${id} 在校验与写入之间发生变化，拒绝写入`);
    }
  }
}

function reportFor(ids, plan) {
  const reasons = Object.fromEntries(
    [...plan.reasonCounts.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  );
  return {
    schema_version: 1,
    total: ids.length,
    published: plan.entries.length,
    excluded: plan.excluded.length,
    reasons,
    packages: plan.excluded,
  };
}

function writePlan(root, plan, report) {
  mkdirSync(join(root, 'catalog'), { recursive: true });
  for (const write of plan.adapterWrites) writeIfChanged(FS, write.path, write.text);
  writeIfChanged(FS, join(root, 'repository.json'), repositoryJsonText());
  writeIfChanged(FS, join(root, 'catalog', 'README.md'), catalogReadmeText(plan.entries));
  writeIfChanged(FS, join(root, 'catalog', 'incompatible.json'), `${JSON.stringify(report, null, 2)}\n`);
  writeIfChanged(FS, join(root, 'catalog', 'index.json'), catalogIndexText(plan.entries));
}

export async function rebuild(root = process.cwd(), options = {}) {
  const repoRoot = resolve(root);
  const oldEntries = readOldEntries(repoRoot);
  const ids = listAdapterIds(repoRoot);
  const context = createValidationContext({ gatewayRoot: options.gatewayRoot });
  let results;
  try {
    const concurrency = Number.isInteger(options.concurrency) && options.concurrency > 0
      ? options.concurrency
      : 8;
    results = await validateAll(repoRoot, context, ids, concurrency);
  } finally {
    context.cleanup();
  }
  const plan = collectPlan(repoRoot, ids, results, oldEntries);
  assertInfrastructureSafe(ids, results, oldEntries, plan);
  if (plan.conflicts.length > 0) {
    throw Error(`同 ID/版本内容变化冲突，拒绝写入：\n${plan.conflicts.join('\n')}`);
  }
  assertSourcesUnchanged(repoRoot, plan);
  const report = reportFor(ids, plan);
  writePlan(repoRoot, plan, report);
  return report;
}

if (import.meta.main) {
  const root = process.argv[2] ?? process.env.ADAPTERS_ROOT ?? process.cwd();
  rebuild(root, { gatewayRoot: process.env.ASG_GATEWAY_ROOT ?? process.env.ASG_ROOT })
    .then((report) => {
      process.stdout.write(
        `[rebuild] 共 ${report.total} 个目录，收录 ${report.published} 个，排除 ${report.excluded} 个\n`,
      );
      for (const [code, count] of Object.entries(report.reasons)) {
        process.stdout.write(`  - ${code}: ${count}\n`);
      }
      process.stdout.write(`不兼容报告：${REPORT_FILE}\n`);
    })
    .catch((error) => {
      process.stderr.write(`[rebuild] 失败：${error?.message ?? error}\n`);
      process.exitCode = 1;
    });
}
