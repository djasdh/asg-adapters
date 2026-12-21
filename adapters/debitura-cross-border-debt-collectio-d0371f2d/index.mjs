const ADAPTER_ID = 'debitura-cross-border-debt-collectio-d0371f2d';
const COVERAGE_PATTERN = /^coverage=([A-Za-z]{2})$/;

function fail(message, code) {
  throw Object.assign(new Error(message), code ? { code } : {});
}

function readResult(result) {
  if (!result || result.isError) {
    const message = result?.content?.[0]?.text || '上游 check_coverage 调用失败';
    fail(message);
  }
  if (result.structuredContent !== undefined) return result.structuredContent;

  const text = result.content?.find((item) => item.type === 'text')?.text;
  if (!text) fail('上游响应缺少结构化内容');
  try {
    return JSON.parse(text);
  } catch {
    fail('上游响应不是合法 JSON');
  }
}

export async function resolve(address, { signal, version }, ctx) {
  const match = COVERAGE_PATTERN.exec(address);
  if (!match) fail('未知地址，应为 coverage=<两位国家代码>', 'OBJECT_INVALID_REF');

  const country = match[1].toUpperCase();
  const result = await ctx.mcp.call('debitura_check_coverage', { country }, { signal });
  const data = readResult(result);

  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    fail('上游覆盖信息格式异常');
  }

  return {
    type: 'coverage',
    data: {
      ...data,
      ref: `${ADAPTER_ID}@coverage=${country}`
    }
  };
}
