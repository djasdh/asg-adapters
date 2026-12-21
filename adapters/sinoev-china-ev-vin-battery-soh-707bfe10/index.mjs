const ADAPTER_ID = 'sinoev-china-ev-vin-battery-soh-707bfe10';
const VIN_PATTERN = /^L[A-HJ-NPR-Z0-9]{16}$/;

function invalidRef(message = '未知地址') {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function textOf(result) {
  if (!result || !Array.isArray(result.content)) return '';
  const block = result.content.find(
    (item) => item && item.type === 'text' && typeof item.text === 'string'
  );
  return block ? block.text : '';
}

function readPayload(result) {
  if (!result) throw new Error('SinoEV 上游未返回结果');
  if (result.isError) {
    const detail = textOf(result).slice(0, 300);
    throw new Error(detail ? `SinoEV 读取失败：${detail}` : 'SinoEV 读取失败');
  }
  if (result.structuredContent != null) return result.structuredContent;

  const text = textOf(result);
  if (!text) throw new Error('SinoEV 返回为空');
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('SinoEV 返回内容不是 JSON');
  }
}

function requireObject(data, label) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error(`SinoEV ${label}返回格式异常`);
  }
  return data;
}

async function resolvePlans(ctx) {
  const result = await ctx.mcp.call('getPlans', {});
  return {
    type: 'plans',
    data: requireObject(readPayload(result), '套餐目录')
  };
}

async function resolveVinCheck(vin, ctx) {
  const result = await ctx.mcp.call('checkVin', { vin });
  return {
    type: 'vin_check',
    data: requireObject(readPayload(result), 'VIN 预检')
  };
}

export async function resolve(address, _options, ctx) {
  if (typeof address !== 'string') throw invalidRef();

  if (address === 'plans=current') {
    return resolvePlans(ctx);
  }

  const match = /^vin_check=(.+)$/.exec(address);
  if (!match) throw invalidRef();

  const vin = match[1];
  if (!VIN_PATTERN.test(vin)) {
    throw invalidRef('VIN 预检地址必须是 17 位中国 L 前缀 VIN');
  }
  return resolveVinCheck(vin, ctx);
}

export const adapterId = ADAPTER_ID;
