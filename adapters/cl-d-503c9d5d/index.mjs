const ROUTES = new Map([
  ['catalog=models', { type: 'catalog', mode: 'catalog', kind: 'models', tool: 'list_models' }],
  ['catalog=keys', { type: 'catalog', mode: 'catalog', kind: 'keys', tool: 'list_keys' }],
  ['balance=current', { type: 'balance', mode: 'single', tool: 'get_balance' }],
  ['billing=current', { type: 'billing', mode: 'single', tool: 'get_billing_summary' }],
  ['usage=current', { type: 'usage', mode: 'single', tool: 'get_usage' }],
]);

function adapterError(code, message, cause) {
  const error = new Error(message);
  error.code = code;
  if (cause !== undefined) error.cause = cause;
  return error;
}

function contentText(result) {
  const content = result && Array.isArray(result.content) ? result.content : [];
  return content
    .filter((part) => part && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n');
}

function upstreamError(result) {
  const text = contentText(result).trim();
  const message = text || '上游工具返回 isError';
  const code = /401|unauthori[sz]ed|authentication|oauth|api[- ]?key/i.test(message)
    ? 'OBJECT_AUTH_REQUIRED'
    : 'OBJECT_UPSTREAM_ERROR';
  return adapterError(code, message);
}

function payloadOf(result) {
  if (!result || typeof result !== 'object') {
    throw adapterError('OBJECT_INVALID_RESPONSE', '上游未返回结果');
  }
  if (result.isError) throw upstreamError(result);
  if (result.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }
  const text = contentText(result).trim();
  if (!text) {
    throw adapterError('OBJECT_INVALID_RESPONSE', '上游结果没有结构化内容');
  }
  try {
    return JSON.parse(text);
  } catch (error) {
    throw adapterError('OBJECT_INVALID_RESPONSE', '上游文本内容不是 JSON', error);
  }
}

function validateRows(rows) {
  if (rows.some((row) => !row || typeof row !== 'object' || Array.isArray(row))) {
    throw adapterError('OBJECT_INVALID_RESPONSE', '上游目录条目不是对象');
  }
  return rows;
}

function rowsFrom(payload) {
  if (Array.isArray(payload)) return validateRows(payload);
  if (!payload || typeof payload !== 'object') {
    throw adapterError('OBJECT_INVALID_RESPONSE', '上游目录不是对象或数组');
  }
  for (const key of ['data', 'items', 'models', 'keys', 'results']) {
    if (Array.isArray(payload[key])) return validateRows(payload[key]);
  }
  throw adapterError('OBJECT_INVALID_RESPONSE', '上游目录缺少条目数组');
}

async function callTool(ctx, tool) {
  try {
    return await ctx.mcp.call(tool, {});
  } catch (error) {
    const detail = error && error.message ? error.message : String(error);
    throw adapterError('OBJECT_UPSTREAM_ERROR', `调用 ${tool} 失败：${detail}`, error);
  }
}

async function readCatalog(route, ctx) {
  const result = await callTool(ctx, route.tool);
  const items = rowsFrom(payloadOf(result));
  return { kind: route.kind, count: items.length, items };
}

async function readSingleton(route, ctx) {
  const result = await callTool(ctx, route.tool);
  const payload = payloadOf(result);
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
    throw adapterError('OBJECT_INVALID_RESPONSE', '上游账户结果不是对象');
  }
  return payload;
}

export async function resolve(address, _options, ctx) {
  const route = ROUTES.get(address);
  if (!route) {
    throw adapterError('OBJECT_INVALID_REF', `未知地址：${address}`);
  }
  if (route.mode === 'catalog') {
    const data = await readCatalog(route, ctx);
    return { type: 'catalog', data };
  }
  const data = await readSingleton(route, ctx);
  return { type: route.type, data };
}
