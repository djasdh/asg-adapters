const ADAPTER_ID = 'trendstec-reply-5579e9a0';
const TOOL = 'trendstec_reply_5579e9a0_list_clients';
const TYPE = 'agency';
const LIST_ADDRESS = 'list';
const ID_PREFIX = 'id:';
const AUTH_MESSAGE = '需要有效的 Trendstec Reply API 密钥（Authorization: Bearer trk_…）';

export async function resolve(address, { signal }, ctx) {
  const id = parseAddress(address);
  const rows = await listClients(ctx, signal);
  if (id === null) return collectionOf(rows);
  const row = rows.find((candidate) => candidate.id === id);
  if (!row) throw fail('OBJECT_NOT_FOUND', `未找到客户工作区：${id}`);
  return { type: TYPE, data: row.data };
}

function parseAddress(address) {
  if (address === LIST_ADDRESS) return null;
  if (typeof address !== 'string' || !address.startsWith(ID_PREFIX)) throw invalidRef();
  const raw = address.slice(ID_PREFIX.length);
  if (!raw) throw invalidRef();
  return decodeId(raw);
}

function decodeId(raw) {
  try {
    const id = decodeURIComponent(raw);
    if (id) return id;
  } catch {
    // 非法百分号编码按无效地址处理
  }
  throw invalidRef();
}

async function listClients(ctx, signal) {
  let result;
  try {
    result = await ctx.mcp.call(TOOL, {}, { signal });
  } catch (err) {
    throw normalizeThrown(err);
  }
  if (isRecord(result) && result.isError === true) throw toolFailure(result);
  const rows = extractRows(dataOf(result));
  if (!rows) throw upstreamInvalid('list_clients 响应中没有客户工作区数组');
  return normalizeRows(rows);
}

function dataOf(result) {
  if (!isRecord(result)) throw upstreamInvalid('上游响应不是对象');
  const structured = result.structuredContent;
  if (structured !== undefined && structured !== null) return structured;
  const parts = Array.isArray(result.content) ? result.content : [];
  const textPart = parts.find(
    (part) => isRecord(part) && part.type === 'text' && typeof part.text === 'string'
  );
  if (!textPart) throw upstreamInvalid('上游响应没有 structuredContent 或文本内容');
  try {
    return JSON.parse(textPart.text);
  } catch {
    throw upstreamInvalid('上游文本内容不是 JSON');
  }
}

function extractRows(data) {
  if (Array.isArray(data)) return data;
  if (!isRecord(data)) return null;
  for (const key of ['clients', 'items', 'data']) {
    if (Array.isArray(data[key])) return data[key];
  }
  return null;
}

function normalizeRows(rows) {
  return rows.map(normalizeRow);
}

function normalizeRow(row, index) {
  if (!isRecord(row)) throw upstreamInvalid(`客户工作区第 ${index + 1} 项不是对象`);
  const id = readId(row);
  if (!id) throw upstreamInvalid(`客户工作区第 ${index + 1} 项缺少可用 ID`);
  return { id, data: row, text: readText(row, id) };
}

function readId(row) {
  const value = row.id ?? row.client_id ?? row.workspace_id ?? row.clientId ?? row.workspaceId;
  if (typeof value === 'string' && value.trim()) return value.trim();
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return null;
}

function readText(row, id) {
  const value = row.name ?? row.client_name ?? row.business_name ?? row.email ?? row.domain ?? row.website;
  if (typeof value === 'string' && value.trim()) return `${value.trim()}（${id}）`;
  return `客户工作区 ${id}`;
}

function collectionOf(rows) {
  const items = rows.map((row) => ({ ref: makeRef(row.id), text: row.text }));
  return { type: TYPE, data: { items } };
}

function makeRef(id) {
  return `${ADAPTER_ID}@${TYPE}=${ID_PREFIX}${encodeURIComponent(id)}`;
}

function toolFailure(result) {
  const message = resultText(result);
  if (looksLikeAuth(message)) return fail('OBJECT_AUTH_REQUIRED', AUTH_MESSAGE);
  const suffix = message ? '：' + message : '';
  return fail('OBJECT_UPSTREAM_ERROR', 'list_clients 调用失败' + suffix);
}

function resultText(result) {
  const parts = Array.isArray(result?.content) ? result.content : [];
  const text = parts
    .filter((part) => isRecord(part) && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
  return text.slice(0, 500);
}

function normalizeThrown(err) {
  const message = err instanceof Error ? err.message : String(err ?? '未知错误');
  if (isRecord(err) && (err.status === 401 || err.status === 403)) {
    return fail('OBJECT_AUTH_REQUIRED', AUTH_MESSAGE);
  }
  if (looksLikeAuth(message)) return fail('OBJECT_AUTH_REQUIRED', AUTH_MESSAGE);
  return fail('OBJECT_UPSTREAM_ERROR', `无法调用 list_clients：${message}`);
}

function looksLikeAuth(text) {
  return /unauthori[sz]ed|forbidden|authorization|bearer|api[_ -]?key|invalid.{0,16}(?:token|key)|missing.{0,16}(?:token|key)|401|403|未授权|认证失败|密钥/i.test(
    text
  );
}

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function invalidRef() {
  return fail(
    'OBJECT_INVALID_REF',
    `无效地址；请使用 ${ADAPTER_ID}@agency=list 或 ${ADAPTER_ID}@agency=id:<编码后的 ID>`
  );
}

function upstreamInvalid(message) {
  return fail('OBJECT_UPSTREAM_INVALID', message);
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
