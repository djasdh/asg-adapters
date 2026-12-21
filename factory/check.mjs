import { rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { validId } from './files.mjs';
import { validatePackage } from './validation.mjs';

export function assemble(config) {
  if (!config?.sources || config.search) return config;
  const { sources, ...other } = config;
  return { search: { sources }, ...other };
}

function invalidIdResult(id) {
  return { ok: false, adapterId: id, errors: [{ code: 'ID_INVALID', message: '非法适配器名称' }] };
}

function failure(dir, id, options) {
  if (!validId(id)) return invalidIdResult(id);
  return validatePackage(dir, id, options);
}

export function validationReport(result) {
  const manifest = result.manifest;
  return {
    schema_version: 1,
    adapterId: result.adapterId,
    version: manifest.version,
    name: manifest.name,
    ...(manifest.description !== undefined ? { description: manifest.description } : {}),
    provides: manifest.provides ?? [],
    services: manifest.services ?? [],
    objects: manifest.objects ?? [],
    requires: result.requires,
    gatewayMin: result.gatewayMin,
    files: result.files,
    capabilities: result.capabilities,
  };
}

function errorDetails(errors) {
  const list = Array.isArray(errors) ? errors : [];
  if (list.length === 0) return '未知错误';
  return list.map((item) => `${item.code}: ${item.message}`).join('；');
}

function checkError(errors) {
  const error = new Error(`适配器校验失败：${errorDetails(errors)}`);
  error.code = errors?.[0]?.code ?? 'VALIDATION_FAILED';
  error.errors = errors ?? [];
  return error;
}

export function check(dir, id, options = {}) {
  const result = failure(dir, id, options);
  if (result.ok) return result;
  throw checkError(result.errors);
}

function serializeFailure(error) {
  const errors = Array.isArray(error?.errors) ? error.errors : [];
  if (errors.length === 0) return error?.message ?? String(error);
  return errors.map((item) => `[${item.code}] ${item.message}`).join('\n');
}

function writeReport(reportPath, result) {
  writeFileSync(reportPath, `${JSON.stringify(validationReport(result), null, 2)}\n`, 'utf8');
}

function runCli(dirArg, id, reportArg) {
  if (!dirArg || !id) {
    process.stderr.write('用法: node factory/check.mjs <adapterDir> <adapterId> [validationReportJson]\n');
    process.exitCode = 2;
    return;
  }
  const reportPath = reportArg ? resolve(reportArg) : undefined;
  if (reportPath) rmSync(reportPath, { force: true });
  try {
    const result = check(resolve(dirArg), id);
    if (reportPath) writeReport(reportPath, result);
    process.stdout.write(`[check] ${id} ok capabilities=${result.capabilities.length}\n`);
  } catch (error) {
    process.stderr.write(`[check] ${id} 失败\n${serializeFailure(error)}\n`);
    process.exitCode = 1;
  }
}

if (import.meta.main) runCli(...process.argv.slice(2, 5));
