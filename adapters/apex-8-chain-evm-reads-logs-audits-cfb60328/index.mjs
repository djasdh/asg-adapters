const ADAPTER_ID = 'apex-8-chain-evm-reads-logs-audits-cfb60328';
const CHAINS = new Set([
  'base',
  'ethereum',
  'arbitrum',
  'optimism',
  'polygon',
  'bnb',
  'arc'
]);
const REF_PATTERN = /^(contract|crypto)=([a-z]+):(0x[0-9a-fA-F]{40})$/;
const TOOL_BY_TYPE = {
  contract: 'contract_audit',
  crypto: 'token_rug_gate'
};

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  throw error;
}

function parseRef(address) {
  const match = REF_PATTERN.exec(address);
  if (!match || !CHAINS.has(match[2])) {
    fail('未知地址；应为 contract=<chain>:<0x地址> 或 crypto=<chain>:<0x地址>', 'OBJECT_INVALID_REF');
  }
  return {
    type: match[1],
    chain: match[2],
    address: match[3].toLowerCase()
  };
}

function textOf(result) {
  const part = result?.content?.find?.((item) => item?.type === 'text');
  return part?.text;
}

function parseText(result) {
  const text = textOf(result);
  if (!text) fail('上游响应为空', 'OBJECT_INVALID_RESPONSE');
  try {
    return JSON.parse(text);
  } catch {
    fail('上游响应不是 JSON 对象', 'OBJECT_INVALID_RESPONSE');
  }
}

function errorCode(message) {
  return /payment|402|x402|api[-_ ]?key|unauthor|forbidden|credit|pass/i.test(message)
    ? 'OBJECT_AUTH_REQUIRED'
    : undefined;
}

function assertObject(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    fail('上游响应不是对象', 'OBJECT_INVALID_RESPONSE');
  }
  return data;
}

function payloadOf(result) {
  if (!result?.isError) {
    return assertObject(result?.structuredContent ?? parseText(result));
  }
  const message = textOf(result) || '上游读取失败';
  fail(message, errorCode(message));
}

function callArgs(target) {
  return target.type === 'crypto'
    ? { token: target.address, chain: target.chain }
    : { address: target.address, chain: target.chain };
}

function makeRef(type, target) {
  return `${ADAPTER_ID}@${type}=${target.chain}:${target.address}`;
}

async function callUpstream(tool, args, ctx) {
  try {
    return await ctx.mcp.call(tool, args);
  } catch (error) {
    fail(`上游调用失败: ${error.message}`, 'OBJECT_UPSTREAM_UNAVAILABLE');
  }
}

export async function resolve(address, _options, ctx) {
  const target = parseRef(address);
  const result = await callUpstream(TOOL_BY_TYPE[target.type], callArgs(target), ctx);
  const data = payloadOf(result);

  if (target.type === 'crypto') {
    return {
      type: 'crypto',
      data,
      links: {
        contract: {
          ref: makeRef('contract', target),
          text: '该代币合约的审计结果'
        }
      }
    };
  }
  return { type: 'contract', data };
}
