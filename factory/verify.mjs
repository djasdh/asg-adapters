#!/usr/bin/env node
/** ASG 扩展适配器真实验证入口。
 *
 * 用法：node factory/verify.mjs <adapterDir> <outputJsonPath>
 * 环境：ASG_ROOT 指向解包后的 ASG 0.6.2 linux x64；ASG_PYTHON 按需指向内嵌解释器。
 * 本脚本只读取适配器目录，在临时根中装配扩展与 gateway.yaml，真实启动 HTTP /mcp
 * 调用 python 工具执行 discover/resolve/search/link 检查，最后写出受控 JSON 报告。
 */

import { existsSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import process from "node:process";
import { VerifyError, errorCode } from "./verify/errors.mjs";
import { addCheck, createReport, finalizeReport, writeReport } from "./verify/report.mjs";
import { isCommandAvailable, loadAdapterManifest, prepareWorkspace } from "./verify/setup.mjs";
import { buildProbeConfig, runRuntimeProbe } from "./verify/runtime.mjs";
import { packageIdentityForDirectory } from "./verification-identity.mjs";

const USAGE = "用法: node factory/verify.mjs <adapterDir> <outputJsonPath>";

function checkAsgRoot(report) {
  const configured = process.env.ASG_ROOT?.trim();
  if (!configured) {
    addCheck(report, { kind: "environment", ref: "ASG_ROOT", status: "untested", code: "ASG_ROOT_MISSING" });
    return null;
  }
  const asgRoot = resolve(configured);
  if (!existsSync(join(asgRoot, "dist", "server.js"))) {
    addCheck(report, { kind: "environment", ref: "ASG_ROOT", status: "untested", code: "ASG_ROOT_INVALID" });
    return null;
  }
  addCheck(report, { kind: "environment", ref: "ASG_ROOT", status: "passed" });
  return asgRoot;
}

function checkPython(asgRoot, report) {
  const configured = process.env.ASG_PYTHON?.trim();
  if (configured) {
    const ok = isCommandAvailable(configured);
    addCheck(report, {
      kind: "environment",
      ref: "ASG_PYTHON",
      status: ok ? "passed" : "untested",
      code: ok ? undefined : "ASG_PYTHON_MISSING",
    });
    return ok;
  }
  const bundled = join(asgRoot, "runtime", "python", "interpreter", "bin", "python3");
  const ok = isCommandAvailable(bundled);
  addCheck(report, {
    kind: "environment",
    ref: "ASG_PYTHON",
    status: ok ? "passed" : "untested",
    code: ok ? undefined : "ASG_PYTHON_MISSING",
  });
  return ok;
}

function findMissingManifest(manifest) {
  let configError;
  try {
    const probeConfig = buildProbeConfig(manifest, {}, null);
    if (!probeConfig.expect_objects && !probeConfig.expect_search) {
      configError = { kind: "extension-load", status: "untested", code: "NO_OBJECT_OR_SEARCH" };
    }
  } catch (error) {
    configError = { kind: "manifest", status: "failed", code: errorCode(error, "MANIFEST_INVALID") };
  }
  return configError;
}

async function runVerification(adapterDir, report) {
  let manifest;
  try {
    manifest = loadAdapterManifest(adapterDir);
  } catch (error) {
    addCheck(report, {
      kind: "manifest",
      status: error instanceof VerifyError ? error.status : "failed",
      code: errorCode(error, "MANIFEST_INVALID"),
    });
    return;
  }
  report.adapterId = manifest.id;
  Object.assign(report, packageIdentityForDirectory(adapterDir, manifest));
  addCheck(report, { kind: "manifest", ref: manifest.id, status: "passed" });
  const early = findMissingManifest(manifest);
  if (early) {
    addCheck(report, early);
    return;
  }
  const asgRoot = checkAsgRoot(report);
  if (!asgRoot || !checkPython(asgRoot, report)) return;
  const workspace = await prepareWorkspace(adapterDir, manifest, asgRoot, report);
  if (!workspace) return;
  try {
    await runRuntimeProbe({
      asgRoot,
      tempRoot: workspace.tempRoot,
      manifest,
      config: workspace.config,
      skipCallsReason: workspace.skipCallsReason,
      report,
    });
  } finally {
    rmSync(workspace.tempRoot, { recursive: true, force: true, maxRetries: 3 });
  }
}

async function main(argv) {
  if (argv.length !== 2 || !argv.every(Boolean)) {
    process.stderr.write(`${USAGE}\n`);
    process.exitCode = 2;
    return;
  }
  const startedAt = Date.now();
  const adapterDir = resolve(argv[0]);
  const outputPath = resolve(argv[1]);
  const report = createReport();
  try {
    await runVerification(adapterDir, report);
  } catch (error) {
    addCheck(report, {
      kind: "verify",
      status: error instanceof VerifyError ? error.status : "failed",
      code: errorCode(error, "VERIFY_ERROR"),
    });
  }
  finalizeReport(report, Date.now() - startedAt);
  try {
    writeReport(outputPath, report);
  } catch {
    process.stderr.write("[verify] report write failed\n");
    process.exitCode = 1;
    return;
  }
  process.stdout.write(`[verify] status=${report.status} checks=${report.checks.length}\n`);
}

main(process.argv.slice(2)).catch(() => {
  process.stderr.write("[verify] unexpected failure\n");
  process.exitCode = 1;
});
