const ADAPTER_ID = 'can-i-pay-with-crypto-822723e9';
const FILTER_KEYS = new Set(['asset', 'network', 'product', 'country']);

function invalidRef(message) {
  return Object.assign(new Error(`${ADAPTER_ID}: ${message}`), { code: 'OBJECT_INVALID_REF' });
}

function parseFilters(query) {
  const filters = {};
  for (const [key, raw] of new URLSearchParams(query)) {
    const value = raw.trim();
    if (!FILTER_KEYS.has(key) || !value) {
      throw invalidRef(`不支持的查询参数：${key}`);
    }
    if (Object.prototype.hasOwnProperty.call(filters, key)) {
      throw invalidRef(`重复的查询参数：${key}`);
    }
    filters[key] = value;
  }
  return filters;
}

function parseAddress(address, prefix) {
  const match = new RegExp(`^${prefix}=([^?]+)(?:\\?(.*))?$`).exec(address);
  if (!match) throw invalidRef('未知地址格式');
  let name;
  try {
    name = decodeURIComponent(match[1]).trim();
  } catch {
    throw invalidRef('地址编码无效');
  }
  if (!name || name.includes('/') || name.includes('://')) {
    throw invalidRef('仅支持裸域名或名称，不含路径或 URL');
  }
  return { name, filters: parseFilters(match[2] || '') };
}

function upstreamMessage(response) {
  const textPart = Array.isArray(response?.content)
    ? response.content.find((part) => part?.type === 'text' && typeof part.text === 'string')
    : null;
  return textPart?.text?.trim() || '上游读取失败';
}

function readPayload(response) {
  if (!response || response.isError === true) {
    throw new Error(upstreamMessage(response));
  }
  if (response.structuredContent != null) return response.structuredContent;

  const textParts = Array.isArray(response.content)
    ? response.content.filter((part) => part?.type === 'text' && typeof part.text === 'string')
    : [];
  const text = textParts.map((part) => part.text).join('\n').trim();
  if (!text) throw new Error('上游未返回可用数据');
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

async function callUpstream(tool, args, signal, ctx) {
  const response = await ctx.mcp.call(tool, args, { signal });
  return readPayload(response);
}

export async function resolve(address, { signal } = {}, ctx) {
  if (typeof address !== 'string') throw invalidRef('地址必须是字符串');

  if (address.startsWith('store=')) {
    const { name: merchant, filters } = parseAddress(address, 'store');
    const data = await callUpstream('check_payment_support', { merchant, ...filters }, signal, ctx);
    return { type: 'store', data };
  }

  if (address.startsWith('crypto=')) {
    const { name: asset, filters } = parseAddress(address, 'crypto');
    const data = await callUpstream('find_merchants', { asset, ...filters }, signal, ctx);
    return { type: 'crypto', data };
  }

  throw invalidRef('未知地址类型');
}
