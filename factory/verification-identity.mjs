/** 验收报告身份匹配与包摘要计算（只读文件/JSON，不执行适配器入口）。 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse as parseYaml } from 'yaml';
import {
  GATEWAY_MIN,
  INSTALL_FILES,
  buildAdapterJson,
  deriveRequires,
  isPlainObject,
  normalizeStatus,
} from './repository.mjs';

export function matchingVerificationStatus(report, identity) {
  if (
    !isPlainObject(report) ||
    report.adapterId !== identity.id ||
    report.version !== identity.version ||
    report.packageSha256 !== identity.packageSha256
  ) {
    return null;
  }
  return normalizeStatus(report.status, null);
}

export function evaluateVerification({ identity, report, oldEntry }) {
  const reportStatus = matchingVerificationStatus(report, identity);
  if (reportStatus !== null) return { status: reportStatus, applicable: true };
  return { status: matchingVerificationStatus(oldEntry, identity) ?? 'untested', applicable: false };
}

export function packageIdentityForDirectory(adapterDir, manifest) {
  try {
    const files = {};
    for (const name of INSTALL_FILES) {
      files[name] = readFileSync(join(adapterDir, name));
    }
    const config = parseYaml(files['gateway.yaml'].toString('utf8'));
    const built = buildAdapterJson({
      id: manifest.id,
      version: manifest.version,
      requires: deriveRequires(config),
      files,
      gatewayMin: GATEWAY_MIN,
    });
    return { version: manifest.version, packageSha256: built.packageSha256 };
  } catch {
    return undefined;
  }
}
