/** 验证器内部错误：只暴露稳定错误码，避免把响应体、凭据或路径带入报告。 */

export class VerifyError extends Error {
  constructor(code, status = "failed") {
    super(code);
    this.name = "VerifyError";
    this.code = code;
    this.status = status;
  }
}

const SAFE_CODE_RE = /^[A-Za-z][A-Za-z0-9_.:-]{0,79}$/;

export function safeCode(value) {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!SAFE_CODE_RE.test(trimmed)) return undefined;
  return trimmed;
}

export function errorCode(error, fallback = "ERROR") {
  const code = safeCode(error?.code);
  return code ?? fallback;
}
