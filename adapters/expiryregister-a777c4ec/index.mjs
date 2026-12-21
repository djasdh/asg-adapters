const ADAPTER_ID = 'expiryregister-a777c4ec';

const ROUTES = {
  'account=status': { type: 'account', tool: 'get_account_status' },
  'items=all': { type: 'items', tool: 'list_items' }
};

function failure(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function resultText(result) {
  if (!Array.isArray(result?.content)) return '';
  return result.content
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
}

function looksUnauthorized(message) {
  return /401|unauthori[sz]ed|authentication|oauth|sign[\s-]?in/i.test(String(message ?? ''));
}

function decodeResult(result) {
  if (isObject(result?.structuredContent)) return result.structuredContent;

  const text = resultText(result);
  if (!text) throw failure('ExpiryRegister 返回了空结果');

  try {
    const parsed = JSON.parse(text);
    if (isObject(parsed)) return parsed;
    if (Array.isArray(parsed)) return { items: parsed };
  } catch {
    // 上游可能返回纯文本，按文本原样承载。
  }

  return { text };
}

async function callReadTool(tool, ctx) {
  let result;
  try {
    result = await ctx.mcp.call(tool, {});
  } catch (error) {
    if (looksUnauthorized(error?.message)) {
      throw failure('ExpiryRegister 需要先在客户端完成 OAuth 登录授权', 'OBJECT_AUTH_REQUIRED');
    }
    throw error;
  }

  if (result?.isError) {
    const message = resultText(result) || '未知上游错误';
    if (looksUnauthorized(message)) {
      throw failure('ExpiryRegister 需要先在客户端完成 OAuth 登录授权', 'OBJECT_AUTH_REQUIRED');
    }
    throw failure(`ExpiryRegister 读取失败：${message}`);
  }

  return result;
}

export async function resolve(address, _options, ctx) {
  const route = ROUTES[address];
  if (!route) throw failure(`${ADAPTER_ID} 不支持该地址`, 'OBJECT_INVALID_REF');

  const result = await callReadTool(route.tool, ctx);
  return { type: route.type, data: decodeResult(result) };
}
