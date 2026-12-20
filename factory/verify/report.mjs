/** 报告模型、检查项清洗与最终状态汇总。 */

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { safeCode } from "./errors.mjs";

const CHECK_STATUSES = new Set(["passed", "failed", "untested"]);
const PRECONDITION_KINDS = new Set(["environment", "manifest", "gateway-config", "workspace", "object-discover", "search-discover"]);

export function createReport() {
  return { status: "untested", checks: [] };
}

function redactSensitiveQuery(text) {
  return text.replace(
    /([?&](?:token|api[_-]?key|secret|password|passwd|authorization|cookie|key)=)[^&#\s]*/gi,
    "$1[REDACTED]",
  );
}

export function sanitizeRef(value) {
  if (typeof value !== "string") return undefined;
  const cleaned = redactSensitiveQuery(
    value
      .replace(/[\u0000-\u001f\u007f]+/g, " ")
      .replace(/\/\/[^/@\s]+@/g, "//[REDACTED]@")
      .trim(),
  );
  if (!cleaned) return undefined;
  return cleaned.length <= 240 ? cleaned : `${cleaned.slice(0, 237)}...`;
}

function normalizeStatus(status) {
  return CHECK_STATUSES.has(status) ? status : "failed";
}

export function addCheck(report, check) {
  const item = {
    kind: typeof check.kind === "string" && check.kind ? check.kind.slice(0, 80) : "unknown",
    status: normalizeStatus(check.status),
  };
  const ref = sanitizeRef(check.ref);
  if (ref) item.ref = ref;
  const code = safeCode(check.code);
  if (code) item.code = code;
  report.checks.push(item);
}

function countChecks(checks) {
  const counts = { passed: 0, failed: 0, untested: 0 };
  for (const check of checks) {
    if (check.status === "passed") counts.passed += 1;
    else if (check.status === "failed") counts.failed += 1;
    else counts.untested += 1;
  }
  return counts;
}

function hasCorePassed(checks) {
  return checks.some(
    (check) => check.status === "passed" && !PRECONDITION_KINDS.has(check.kind),
  );
}

function deriveStatus(checks) {
  const counts = countChecks(checks);
  const corePassed = hasCorePassed(checks);
  if (counts.failed > 0) return corePassed ? "partial" : "failed";
  if (counts.untested === 0) return corePassed ? "passed" : "untested";
  return corePassed ? "partial" : "untested";
}

function reasonFor(status) {
  if (status === "failed") return "检查失败";
  if (status === "partial") return "部分检查通过，其余检查失败或未测试";
  if (status === "untested") return "前置条件不足或未执行有效检查";
  return undefined;
}

export function finalizeReport(report, elapsedMs) {
  const status = deriveStatus(report.checks);
  report.status = status;
  const reason = reasonFor(status);
  if (reason) report.reason = reason;
  else delete report.reason;
  report.elapsedMs = Math.max(0, Math.round(elapsedMs));
  return report;
}

export function writeReport(outputPath, report) {
  mkdirSync(dirname(outputPath), { recursive: true });
  writeFileSync(outputPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
}
