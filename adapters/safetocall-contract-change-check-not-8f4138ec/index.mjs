const SUPPORTED_CHAINS = new Set([1, 10, 56, 137, 8453, 42161]);
const CONTRACT_REF = /^contract=(\d+):(0x[0-9a-fA-F]{40})$/;

function invalidRef(message) {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function parseRef(address) {
  const match = CONTRACT_REF.exec(address);
  if (!match) throw invalidRef('地址应为 contract=<chainId>:<0x地址>');
  const chainId = Number(match[1]);
  if (!SUPPORTED_CHAINS.has(chainId)) throw invalidRef('不支持的链 ID');
  return { chainId, contractAddress: match[2] };
}

function parseTextResult(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  const textItem = content.find((item) => item?.type === 'text' && typeof item.text === 'string');
  if (!textItem) throw new Error('SafeToCall 返回了无法识别的结果');
  try {
    return JSON.parse(textItem.text);
  } catch {
    throw new Error('SafeToCall 返回的文本不是 JSON');
  }
}

function extractData(result) {
  if (result?.isError) {
    throw Object.assign(new Error('SafeToCall 检查失败'), { code: 'OBJECT_UNAVAILABLE' });
  }
  const data = result?.structuredContent ?? parseTextResult(result);
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('SafeToCall 返回的数据格式无效');
  }
  return data;
}

export async function resolve(address, { signal, version }, ctx) {
  const { chainId, contractAddress } = parseRef(address);
  const result = await ctx.mcp.call('check_contract_before_send', {
    chain_id: chainId,
    address: contractAddress
  });
  const data = extractData(result);
  return { type: 'contract', data };
}
