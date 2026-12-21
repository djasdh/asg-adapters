import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { batch, read, save, saveRows, json, rows, tasks } from './files.mjs';
import { plan, resultOf } from './dispatch.mjs';
import {
  GATEWAY_MIN,
  INSTALL_FILES,
  SHA256_RE,
  buildAdapterJson,
  buildIndexEntry,
  catalogIndexText,
  catalogReadmeText,
  isPlainObject,
  isPlainString,
  normalizeRequires,
  repositoryJsonText,
  sha256Hex,
  versionConflicts,
  writeIfChanged,
} from './repository.mjs';
import { evaluateVerification, matchingVerificationStatus } from './verification-identity.mjs';

const FS = { readFileSync, writeFileSync };
const PAUSED_REASONS = new Set(['quota', 'model_auth']);

function optional(file) {
  try {
    return json(file);
  } catch {
    return undefined;
  }
}

function artifactDir(id) {
  for (const candidate of [`.out/${id}-final`, `.out/${id}`]) {
    if (existsSync(candidate)) return candidate;
  }
  if (!existsSync('.out')) return `.out/${id}`;
  const flat = ['.out/validation.json', '.out/verification.json', '.out/generation.json']
    .map((file) => optional(file))
    .find((value) => value && value.adapterId === id);
  return flat ? '.out' : `.out/${id}`;
}

function reportBasicError(report, id) {
  if (!isPlainObject(report)) return '缺少 validation.json';
  if (report.schema_version !== 1) return 'validation.json schema 不支持';
  if (report.adapterId !== id) return 'validation.json 目标不匹配';
  return undefined;
}

function reportVersionError(report) {
  if (typeof report.version !== 'string' || !isPlainString(report.name)) {
    return 'validation.json 缺少版本或名称';
  }
  if (report.gatewayMin !== GATEWAY_MIN) return 'validation.json gatewayMin 不符';
  return undefined;
}

function reportSummaryShapeError(report) {
  if (!Array.isArray(report.objects)) return 'validation.json 缺少 objects';
  if (!Array.isArray(report.capabilities) || report.capabilities.length === 0) {
    return 'validation.json 能力记录为空';
  }
  if (!validRequiresObject(report.requires)) return 'validation.json requires 形状非法';
  return undefined;
}

function reportIdentityError(report, id) {
  return (
    reportBasicError(report, id) ??
    reportVersionError(report) ??
    reportSummaryShapeError(report) ??
    validFilesReport(report.files)
  );
}

function isStringList(list) {
  return Array.isArray(list) && list.every(isPlainString);
}

function validRequiresObject(requires) {
  if (!isPlainObject(requires)) return false;
  if (Object.keys(requires).some((key) => !['commands', 'credentials'].includes(key))) return false;
  return isStringList(requires.commands) && isStringList(requires.credentials);
}

function validFilesReport(files) {
  if (!isPlainObject(files)) return 'validation.json 缺少 files';
  const keys = Object.keys(files);
  if (keys.length !== INSTALL_FILES.length || INSTALL_FILES.some((name) => !keys.includes(name))) {
    return 'validation.json files 字段集合非法';
  }
  for (const name of INSTALL_FILES) {
    if (typeof files[name] !== 'string' || !SHA256_RE.test(files[name])) {
      return `validation.json files.${name} 摘要非法`;
    }
  }
  return undefined;
}

const CAPABILITY_TOOLS = new Set(['search', 'object', 'fetch']);

function capabilityBasicError(record) {
  if (!isPlainObject(record) || !CAPABILITY_TOOLS.has(record.tool)) {
    return 'capabilities 记录形状非法';
  }
  if (!isPlainString(record.sourceId) || !isPlainObject(record.capability)) {
    return 'capabilities 记录缺少 sourceId/capability';
  }
  return undefined;
}

function capabilityDetailError(record, id) {
  const capability = record.capability;
  if (record.tool === 'object') return objectCapabilityError(record.sourceId, capability, id);
  if (record.tool === 'search') return searchCapabilityError(capability);
  return isPlainString(capability.name) ? undefined : 'fetch 能力缺少 name';
}

function capabilityRecordError(record, id) {
  return capabilityBasicError(record) ?? capabilityDetailError(record, id);
}

function objectCapabilityError(sourceId, capability, id) {
  if (sourceId !== id) return 'object 能力 sourceId 必须等于 adapterId';
  if (!isPlainString(capability.type) || typeof capability.searchable !== 'boolean') {
    return 'object 能力缺少 type/searchable';
  }
  return undefined;
}

function searchCapabilityError(capability) {
  if (!isPlainString(capability.category) || typeof capability.requiresQuery !== 'boolean') {
    return 'search 能力缺少 category/requiresQuery';
  }
  return undefined;
}

function reportCapabilitiesError(report, id) {
  for (const record of report.capabilities) {
    const error = capabilityRecordError(record, id);
    if (error) return error;
  }
  return undefined;
}

function readArtifactFiles(dir) {
  const result = { files: {}, optionalFiles: {} };
  for (const name of INSTALL_FILES) {
    const path = `${dir}/${name}`;
    if (!existsSync(path)) return { error: `缺少 ${name}` };
    result.files[name] = readFileSync(path);
  }
  for (const name of ['README.md', 'verification.json', 'generation.json']) {
    const path = `${dir}/${name}`;
    if (existsSync(path)) result.optionalFiles[name] = readFileSync(path);
  }
  return result;
}

function filesDigestError(report, files) {
  for (const name of INSTALL_FILES) {
    if (report.files[name] !== sha256Hex(files[name])) return `validation.json 摘要与文件不符：${name}`;
  }
  return undefined;
}

function manifestReportError(manifest, report, id) {
  if (!isPlainObject(manifest) || manifest.id !== id) return 'manifest 与 validation.json 身份不一致';
  if (manifest.version !== report.version || manifest.name !== report.name) {
    return 'manifest 与 validation.json 版本或名称不一致';
  }
  const objects = Array.isArray(manifest.objects) ? manifest.objects.map((item) => item?.type) : [];
  return JSON.stringify(objects) === JSON.stringify(report.objects)
    ? undefined
    : 'manifest objects 与 validation.json 不一致';
}

function parseManifestBytes(bytes) {
  try {
    return { manifest: JSON.parse(bytes.toString('utf8')) };
  } catch {
    return { error: 'asg-extension.json 不是合法 JSON' };
  }
}

function validateReportFiles(report, id, dir) {
  const identityError = reportIdentityError(report, id);
  if (identityError) return { ok: false, error: identityError };
  const capabilityError = reportCapabilitiesError(report, id);
  if (capabilityError) return { ok: false, error: capabilityError };
  const artifact = readArtifactFiles(dir);
  if (artifact.error) return { ok: false, error: artifact.error };
  const digestError = filesDigestError(report, artifact.files);
  if (digestError) return { ok: false, error: digestError };
  const parsedManifest = parseManifestBytes(artifact.files['asg-extension.json']);
  if (parsedManifest.error) return { ok: false, error: parsedManifest.error };
  const manifestError = manifestReportError(parsedManifest.manifest, report, id);
  if (manifestError) return { ok: false, error: manifestError };
  const adapterJson = buildAdapterJson({
    id,
    version: report.version,
    requires: report.requires,
    files: artifact.files,
    gatewayMin: GATEWAY_MIN,
  });
  return {
    ok: true,
    report,
    manifest: parsedManifest.manifest,
    files: artifact.files,
    optionalFiles: artifact.optionalFiles,
    adapterJson,
  };
}

function readCatalogMap() {
  if (!existsSync('catalog/index.json')) return new Map();
  let parsed;
  try {
    parsed = JSON.parse(readFileSync('catalog/index.json', 'utf8'));
  } catch {
    throw Error('catalog/index.json 损坏，拒绝覆盖');
  }
  if (!Array.isArray(parsed)) throw Error('catalog/index.json 不是数组，拒绝覆盖');
  const map = new Map();
  for (const entry of parsed) {
    if (!isPlainObject(entry) || typeof entry.adapterId !== 'string') {
      throw Error('catalog/index.json 条目损坏，拒绝覆盖');
    }
    map.set(entry.adapterId, entry);
  }
  return map;
}

function existingAdapterInfo(dir) {
  const file = `${dir}/adapter.json`;
  if (!existsSync(file)) return undefined;
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'));
    if (!isPlainObject(parsed)) return undefined;
    return { id: parsed.id, version: parsed.version, sha: sha256Hex(readFileSync(file)) };
  } catch {
    return undefined;
  }
}

function pickField(task, oldEntry, key) {
  if (task && task[key] !== undefined) return task[key];
  return oldEntry?.[key];
}

function manifestObjectTypes(manifest) {
  if (!Array.isArray(manifest.objects)) return [];
  return manifest.objects.map((item) => item.type);
}

function buildEntry(id, validated, task, oldEntry, status) {
  const manifest = validated.manifest;
  const previous = oldEntry ?? {};
  return buildIndexEntry({
    adapterId: id,
    platforms: pickField(task, previous, 'platforms'),
    domain: pickField(task, previous, 'domain'),
    repo: pickField(task, previous, 'repo'),
    url: pickField(task, previous, 'url'),
    objects: manifestObjectTypes(manifest),
    status,
    version: manifest.version,
    name: manifest.name,
    description: manifest.description ?? previous.description,
    aliases: previous.aliases,
    gatewayMin: validated.report.gatewayMin,
    packageSha256: validated.adapterJson.packageSha256,
    requires: normalizeRequires(validated.report.requires),
    capabilities: validated.report.capabilities,
  });
}

function progressResult(id, result, gen) {
  return {
    adapterId: id,
    ...result,
    revision: gen.revision,
    usage: gen.usage,
    elapsedMs: gen.elapsedMs,
  };
}

function pausedPlan(id, gen) {
  const result = resultOf(gen, false, undefined);
  return { id, kind: 'progress', result: progressResult(id, result, gen) };
}

function packageWrites(validated, verificationApplicable) {
  const writes = {
    ...validated.files,
    'adapter.json': validated.adapterJson.bytes,
    ...validated.optionalFiles,
  };
  if (!verificationApplicable) delete writes['verification.json'];
  return writes;
}

function packagePlan(id, task, gen, result, validated, verificationDecision, oldCatalog) {
  const version = validated.manifest.version;
  const oldEntry = oldCatalog.get(id);
  const existing = existingAdapterInfo(`adapters/${id}`);
  const conflicts = versionConflicts(id, version, validated.adapterJson.packageSha256, oldEntry, existing);
  const entry = buildEntry(id, validated, task, oldEntry, verificationDecision.status);
  return {
    id,
    kind: 'package',
    result: progressResult(id, result, gen),
    entry,
    conflicts,
    writes: packageWrites(validated, verificationDecision.applicable),
  };
}

function parseOptionalJsonBytes(bytes) {
  if (!bytes) return undefined;
  try {
    return JSON.parse(bytes.toString('utf8'));
  } catch {
    return undefined;
  }
}

function missingArtifactPlan(id, progressEntry) {
  if (progressEntry?.state === 'paused') {
    return { id, kind: 'progress', result: { ...progressEntry, adapterId: id } };
  }
  return pausedPlan(id, { reason: 'missing_artifact' });
}

function verifiedIdentity(validated) {
  return {
    id: validated.manifest.id,
    version: validated.manifest.version,
    packageSha256: validated.adapterJson.packageSha256,
  };
}

function planNormalTask(task, dir, oldCatalog, progressEntry) {
  const id = task.adapterId;
  const rawGeneration = optional(`${dir}/generation.json`);
  if (!rawGeneration) return missingArtifactPlan(id, progressEntry);
  const gen = rawGeneration;
  if (PAUSED_REASONS.has(gen.reason)) return pausedPlan(id, gen);
  const report = optional(`${dir}/validation.json`);
  const validated = validateReportFiles(report, id, dir);
  if (gen.adapterId !== id || !validated.ok) {
    return { id, kind: 'progress', result: progressResult(id, resultOf(gen, false), gen) };
  }
  const decision = evaluateVerification({
    identity: verifiedIdentity(validated),
    report: parseOptionalJsonBytes(validated.optionalFiles['verification.json']),
    oldEntry: oldCatalog.get(id),
  });
  return packagePlan(id, task, gen, resultOf(gen, true, decision), validated, decision, oldCatalog);
}

function readVerifyOnlyValidation(dir, id) {
  const path = `${dir}/validation.json`;
  if (!existsSync(path)) throw Error('VERIFY_ONLY 缺少 validation.json，拒绝写入');
  let report;
  try {
    report = JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    throw Error('VERIFY_ONLY validation.json 不是合法 JSON');
  }
  const validated = validateReportFiles(report, id, dir);
  if (!validated.ok) throw Error(`VERIFY_ONLY validation.json 无效：${validated.error}`);
  return validated;
}

function diskFile(id, name) {
  try {
    return readFileSync(`adapters/${id}/${name}`);
  } catch {
    throw Error(`VERIFY_ONLY 现有包缺少或无法读取：${name}`);
  }
}

function checkVerifyOnlyDisk(id, oldEntry, validated) {
  const expectedSha = validated.adapterJson.packageSha256;
  if (oldEntry.version !== validated.manifest.version || oldEntry.packageSha256 !== expectedSha) {
    throw Error('VERIFY_ONLY 既有索引与已验证包不一致，拒绝写入');
  }
  if (sha256Hex(diskFile(id, 'adapter.json')) !== expectedSha) {
    throw Error('VERIFY_ONLY 现有 adapter.json 与已验证包不一致，拒绝写入');
  }
  for (const name of INSTALL_FILES) {
    if (sha256Hex(diskFile(id, name)) !== validated.adapterJson.adapter.files[name]) {
      throw Error(`VERIFY_ONLY 现有包与已验证包不一致：${name}`);
    }
  }
}

function planVerifyOnly(id, dir, progressEntry, oldCatalog) {
  if (!existsSync(`${dir}/verification.json`)) {
    return { id, kind: 'progress', result: { ...progressEntry, adapterId: id, state: 'failed', reason: 'verification_missing' } };
  }
  const oldEntry = oldCatalog.get(id);
  if (!oldEntry) throw Error('VERIFY_ONLY 目标不在既有索引中，拒绝写入');
  const validated = readVerifyOnlyValidation(dir, id);
  const raw = validated.optionalFiles['verification.json'];
  const report = parseOptionalJsonBytes(raw);
  checkVerifyOnlyDisk(id, oldEntry, validated);
  const status = matchingVerificationStatus(report, verifiedIdentity(validated));
  if (status === null) throw Error('验收报告缺少有效状态或包身份不匹配，拒绝写入');
  return {
    id,
    kind: 'verify-only',
    result: { ...progressEntry, adapterId: id, state: 'generated', verification: status },
    verificationBytes: raw,
    entry: { ...oldEntry, status },
  };
}

function planTasks(ids, list, progress, oldCatalog, verifyOnly) {
  const plans = [];
  for (const id of ids) {
    const task = list.find((item) => item.adapterId === id);
    const dir = artifactDir(id);
    if (task && verifyOnly === id) {
      const item = planVerifyOnly(id, dir, progress.get(id), oldCatalog);
      plans.push(item);
      progress.set(id, item.result);
      continue;
    }
    if (!task || plan([task], [...progress.values()], 1).length === 0) continue;
    const item = planNormalTask(task, dir, oldCatalog, progress.get(id));
    plans.push(item);
    progress.set(id, item.result);
  }
  return plans;
}

function checkConflicts(plans) {
  const conflicts = plans.flatMap((item) => item.conflicts ?? []);
  if (conflicts.length > 0) throw Error(`同 ID/版本内容变化冲突，拒绝写入：\n${conflicts.join('\n')}`);
}

function applyPlanWrites(plans) {
  for (const item of plans) {
    if (item.kind === 'package') {
      const target = `adapters/${item.id}`;
      mkdirSync(target, { recursive: true });
      for (const [name, bytes] of Object.entries(item.writes)) save(`${target}/${name}`, bytes);
    }
    if (item.kind === 'verify-only') save(`adapters/${item.id}/verification.json`, item.verificationBytes);
  }
}

function updateCatalog(catalog, plans) {
  let changed = false;
  for (const item of plans) {
    if (item.kind === 'progress') continue;
    if (JSON.stringify(catalog.get(item.id)) === JSON.stringify(item.entry)) continue;
    catalog.set(item.id, item.entry);
    changed = true;
  }
  return changed;
}

function writeCatalogIfChanged(changed, catalog) {
  if (!changed) return;
  mkdirSync('catalog', { recursive: true });
  const entries = [...catalog.values()];
  writeIfChanged(FS, 'catalog/README.md', catalogReadmeText(entries));
  writeIfChanged(FS, 'catalog/index.json', catalogIndexText(entries));
}

function summarize(progress, list, updates) {
  const states = Object.entries(Object.groupBy(progress, (x) => x.state)).map(
    ([label, group]) => `${label}：${group.length}`,
  );
  const remaining = plan(list, progress, 1).length;
  const blocked = updates.some((r) => r.state === 'paused') || !updates.some((r) => r.state === 'generated');
  const summary = `首批 ${list.length} 个来源；本轮 ${updates.length} 项；${states.join('，')}。`;
  save(`${batch}/report.md`, `# 首批进度\n\n${summary}\n`);
  console.log(summary);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${summary}\n`);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `more=${Boolean(remaining) && !blocked}\n`);
}

const list = tasks();
const progress = new Map(rows(`${batch}/progress.jsonl`).map((x) => [x.adapterId, x]));
const catalog = readCatalogMap();
const updates = [];
const plans = planTasks(
  JSON.parse(process.env.TASKS ?? '[]'),
  list,
  progress,
  catalog,
  process.env.VERIFY_ONLY,
);
for (const item of plans) updates.push(item.result);
checkConflicts(plans);
applyPlanWrites(plans);
const catalogChanged = updateCatalog(catalog, plans);
saveRows(`${batch}/progress.jsonl`, [...progress.values()]);
writeCatalogIfChanged(catalogChanged, catalog);
writeIfChanged(FS, 'repository.json', repositoryJsonText());
summarize([...progress.values()], list, updates);
