const PREFIX = 'api=gongshang-benefit';
const ALLOWED_KEYS = new Set(['level', 'monthlyWage']);
const SOURCE = 'liuwangcun_compliance_gongshang_benefit';

function invalidRef(message = '地址格式无效，应为 api=gongshang-benefit?level=7-10&monthlyWage=正数') {
  throw Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function parseAddress(address) {
  if (typeof address !== 'string' || !address.startsWith(PREFIX)) invalidRef();
  const suffix = address.slice(PREFIX.length);
  if (suffix && !suffix.startsWith('?')) invalidRef();

  const params = new URLSearchParams(suffix.slice(1));
  for (const key of params.keys()) {
    if (!ALLOWED_KEYS.has(key)) invalidRef(`不支持的参数：${key}`);
  }

  const levelText = params.get('level');
  const wageText = params.get('monthlyWage');
  if (!/^\d+$/.test(levelText ?? '') || !/^\d+(?:\.\d+)?$/.test(wageText ?? '')) {
    invalidRef();
  }

  const level = Number(levelText);
  const monthlyWage = Number(wageText);
  if (level < 7 || level > 10) invalidRef('伤残等级仅支持 7 至 10 级');
  if (!Number.isFinite(monthlyWage) || monthlyWage <= 0) invalidRef('月工资必须为正数');
  return { level, monthlyWage };
}

function readPayload(result) {
  if (result?.structuredContent && typeof result.structuredContent === 'object') {
    return result.structuredContent;
  }
  const text = result?.content?.find?.((item) => item?.type === 'text')?.text;
  if (!text) throw new Error('上游未返回可解析的数据');
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('上游返回内容不是 JSON');
  }
}

function validatePayload(data) {
  const valid = data && typeof data === 'object'
    && typeof data.oneTimeGrantMonths === 'number'
    && typeof data.oneTimeGrant === 'number'
    && typeof data.oneTimeGrantText === 'string'
    && typeof data.basis === 'string';
  if (!valid) throw new Error('上游返回字段与已知结果结构不符');
  return data;
}

export async function resolve(address, _options, ctx) {
  const input = parseAddress(address);
  const result = await ctx.mcp.call(SOURCE, input);
  if (result?.isError) {
    const detail = result?.content?.find?.((item) => item?.type === 'text')?.text;
    throw Object.assign(new Error(detail ? `上游工具调用失败：${detail}` : '上游工具调用失败'), {
      code: 'OBJECT_UPSTREAM_ERROR'
    });
  }
  return { type: 'api', data: validatePayload(readPayload(result)) };
}
