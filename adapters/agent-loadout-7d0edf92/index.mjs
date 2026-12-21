const SOURCE = 'agent_loadout_account_status';
const AUTH_PATTERN = /\b401\b|unauthori[sz]ed|authenticat|oauth|api[ _-]?key|bearer|sign[ -]?in|log[ -]?in|forbidden/i;

function codedError(message, code) {
  return Object.assign(new Error(message), { code });
}

function authLike(text) {
  return AUTH_PATTERN.test(String(text || ''));
}

function firstText(result) {
  if (!Array.isArray(result?.content)) return '';
  const item = result.content.find((part) => part && part.type === 'text' && typeof part.text === 'string');
  return item ? item.text : '';
}

function parseText(text) {
  if (!text) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function normalizePayload(data) {
  if (typeof data === 'string') {
    const parsed = parseText(data);
    return isRecord(parsed) ? parsed : { text: data };
  }
  if (isRecord(data)) return data;
  return { value: data };
}

function payloadFrom(result) {
  if (result && result.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }
  const text = firstText(result);
  if (!text) throw codedError('上游 account_status 未返回内容', 'OBJECT_UPSTREAM_INVALID');
  return parseText(text) ?? { text };
}

function translateThrown(error) {
  const message = error && error.message ? error.message : String(error);
  if (error?.code === 401 || authLike(message)) {
    return codedError(`Loadout 认证失败：${message}`, 'OBJECT_AUTH_REQUIRED');
  }
  return codedError(`读取 Loadout 账户失败：${message}`, 'OBJECT_UPSTREAM_ERROR');
}

function translateResult(result) {
  const text = firstText(result) || '上游未提供错误详情';
  if (authLike(text)) {
    return codedError(`Loadout 认证失败：${text}`, 'OBJECT_AUTH_REQUIRED');
  }
  return codedError(`读取 Loadout 账户失败：${text}`, 'OBJECT_UPSTREAM_ERROR');
}

export async function resolve(address, _options, ctx) {
  if (!/^account=me$/.test(address)) {
    throw codedError('未知地址；仅支持 agent-loadout-7d0edf92@account=me', 'OBJECT_INVALID_REF');
  }
  let result;
  try {
    result = await ctx.mcp.call(SOURCE, {});
  } catch (error) {
    throw translateThrown(error);
  }
  if (result?.isError) throw translateResult(result);
  return { type: 'account', data: normalizePayload(payloadFrom(result)) };
}
