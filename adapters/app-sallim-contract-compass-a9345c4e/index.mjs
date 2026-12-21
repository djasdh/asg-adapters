const ADAPTER_ID = 'app-sallim-contract-compass-a9345c4e';

function objectError(message, code) {
  return Object.assign(new Error(message), { code });
}

function responseText(response) {
  if (!Array.isArray(response?.content)) return '';
  return response.content
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join(' ')
    .slice(0, 500);
}

function classifyError(detail) {
  if (/unauthorized|forbidden|api[_ -]?key|로그인|인증|\b401\b|\b403\b/i.test(detail)) {
    return 'OBJECT_AUTH_REQUIRED';
  }
  if (/not found|no such|찾을 수 없|없는 조문|\b404\b/i.test(detail)) {
    return 'OBJECT_NOT_FOUND';
  }
  return 'OBJECT_UPSTREAM_ERROR';
}

function parseResponse(response) {
  if (response?.structuredContent != null) return response.structuredContent;

  const text = responseText(response);
  if (!text) throw objectError('上游返回了空响应', 'OBJECT_UPSTREAM_ERROR');

  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw objectError('上游响应不是可解析的 JSON', 'OBJECT_UPSTREAM_ERROR');
  }

  if (data == null) throw objectError('上游响应没有业务数据', 'OBJECT_UPSTREAM_ERROR');
  return data;
}

async function callUpstream(ctx, tool, args) {
  let response;
  try {
    response = await ctx.mcp.call(tool, args);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw objectError(`上游调用失败: ${reason}`, 'OBJECT_UPSTREAM_ERROR');
  }

  if (response?.isError) {
    const detail = responseText(response) || '未知工具错误';
    throw objectError(`上游读取失败: ${detail}`, classifyError(detail));
  }

  return parseResponse(response);
}

function onlyKeys(params, allowed) {
  for (const key of params.keys()) {
    if (!allowed.includes(key)) {
      throw objectError(`不支持的地址参数: ${key}`, 'OBJECT_INVALID_REF');
    }
  }
}

function requiredText(params, name) {
  const value = params.get(name)?.trim();
  if (!value) throw objectError(`缺少参数: ${name}`, 'OBJECT_INVALID_REF');
  return value;
}

function queryParams(address, prefix) {
  const match = new RegExp(`^${prefix}\\?(.+)$`).exec(address);
  if (!match) throw objectError('未知地址', 'OBJECT_INVALID_REF');
  return new URLSearchParams(match[1]);
}

function contractArguments(params) {
  onlyKeys(params, ['contract_type', 'estimated_price', 'agency_type']);

  const contractType = requiredText(params, 'contract_type');
  const rawPrice = requiredText(params, 'estimated_price');
  if (!/^\d+$/.test(rawPrice)) {
    throw objectError('estimated_price 必须是正整数', 'OBJECT_INVALID_REF');
  }

  const estimatedPrice = Number(rawPrice);
  if (!Number.isSafeInteger(estimatedPrice) || estimatedPrice <= 0) {
    throw objectError('estimated_price 超出有效范围', 'OBJECT_INVALID_REF');
  }

  const args = { contract_type: contractType, estimated_price: estimatedPrice };
  const agencyType = params.get('agency_type')?.trim();
  if (agencyType) args.agency_type = agencyType;
  return args;
}

function lawArguments(params) {
  onlyKeys(params, ['law_name', 'article_no']);
  return {
    law_name: requiredText(params, 'law_name'),
    article_no: requiredText(params, 'article_no')
  };
}

async function resolveContract(address, ctx) {
  const args = contractArguments(queryParams(address, 'contract'));
  const data = await callUpstream(ctx, 'decide_contract_method', args);
  return { type: 'contract', data };
}

async function resolveLaw(address, ctx) {
  const args = lawArguments(queryParams(address, 'law'));
  const data = await callUpstream(ctx, 'get_law_article', args);
  return { type: 'law', data };
}

export async function resolve(address, _options, ctx) {
  if (typeof address !== 'string') {
    throw objectError('地址必须是字符串', 'OBJECT_INVALID_REF');
  }
  if (address.startsWith('contract?')) return resolveContract(address, ctx);
  if (address.startsWith('law?')) return resolveLaw(address, ctx);
  throw objectError('未知地址', 'OBJECT_INVALID_REF');
}
