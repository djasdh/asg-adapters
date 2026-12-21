const ADAPTER_ID = 'levelrail-973c2120';

function codedError(message, code) {
  return Object.assign(new Error(message), { code });
}

function invalidRef(message) {
  return codedError(message, 'OBJECT_INVALID_REF');
}

function upstreamInvalid(message) {
  return codedError(`上游返回的数据不符合预期：${message}`, 'UPSTREAM_INVALID');
}

function notFound(message) {
  return codedError(message, 'OBJECT_NOT_FOUND');
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function decodePart(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    throw invalidRef('地址中的编码无效');
  }
}

function textOf(result) {
  if (!result || !Array.isArray(result.content)) return '';
  return result.content
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('');
}

function toolError(result) {
  const detail = textOf(result).trim() || '上游工具返回错误';
  const lower = detail.toLowerCase();
  if (/401|403|unauthor|forbidden|api token|permission/.test(lower)) {
    return codedError(`Levelrail 读取失败，需要有效只读 API 令牌：${detail}`, 'OBJECT_AUTH_REQUIRED');
  }
  if (/404|not found|no such/.test(lower)) {
    return codedError(`Levelrail 中未找到目标：${detail}`, 'OBJECT_NOT_FOUND');
  }
  return codedError(`Levelrail 读取失败：${detail}`, 'UPSTREAM_ERROR');
}

function readPayload(result) {
  if (!result) throw codedError('上游没有返回结果', 'UPSTREAM_ERROR');
  if (result.isError) throw toolError(result);
  if (result.structuredContent !== undefined) return result.structuredContent;

  const text = textOf(result).trim();
  if (!text) throw codedError('上游没有返回可解析内容', 'UPSTREAM_ERROR');
  try {
    return JSON.parse(text);
  } catch {
    throw codedError('上游返回的文本不是 JSON', 'UPSTREAM_INVALID');
  }
}

async function callData(tool, args, ctx) {
  let result;
  try {
    result = await ctx.mcp.call(tool, args);
  } catch (error) {
    if (error && error.code) throw error;
    throw codedError(`调用上游工具 ${tool} 失败：${error && error.message ? error.message : String(error)}`, 'UPSTREAM_ERROR');
  }
  return readPayload(result);
}

function findString(record, keys) {
  if (!isRecord(record)) return '';
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'string' && value.trim() !== '') return value;
  }
  return '';
}

function fieldText(row, keys, label) {
  for (const key of keys) {
    const value = row[key];
    if (typeof value === 'string' && value.trim() !== '') return value;
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  }
  throw upstreamInvalid(`${label} 记录缺少标识字段`);
}

function singleRecord(payload, wrapperKeys, label) {
  if (Array.isArray(payload)) throw upstreamInvalid(`${label} 读取返回了列表`);
  if (!isRecord(payload)) throw upstreamInvalid(`${label} 读取未返回对象`);
  for (const key of wrapperKeys) {
    if (payload[key] === null) throw notFound(`未找到${label}`);
    if (isRecord(payload[key])) return payload[key];
  }
  if (isRecord(payload.data)) return payload.data;
  return payload;
}

function rowsFrom(payload, rowKeys, label) {
  if (Array.isArray(payload)) return payload;
  if (!isRecord(payload)) throw upstreamInvalid(`${label}列表未返回对象`);
  for (const key of rowKeys) {
    if (Array.isArray(payload[key])) return payload[key];
  }
  if (isRecord(payload.data)) return rowsFrom(payload.data, rowKeys, label);
  throw upstreamInvalid(`${label}列表缺少记录数组`);
}

function nextCursorFrom(payload) {
  const cursorKeys = ['next_cursor', 'nextCursor'];
  let cursor = findString(payload, cursorKeys);
  if (!cursor && isRecord(payload) && isRecord(payload.data)) {
    cursor = findString(payload.data, cursorKeys);
  }
  return cursor;
}

function oneLine(value) {
  return value.replace(/\s+/g, ' ').trim();
}

function rowSummary(row, identity) {
  const parts = [oneLine(identity)];
  for (const key of ['status', 'state', 'engine', 'region', 'app', 'environment']) {
    const value = row[key];
    if (typeof value === 'string' || typeof value === 'number') {
      parts.push(`${key}=${oneLine(String(value))}`);
    }
  }
  return parts.join(' | ');
}

function buildItems(rows, type, identityKeys, label) {
  return rows.map((row) => {
    if (!isRecord(row)) throw upstreamInvalid(`${label}列表包含非对象记录`);
    const identity = fieldText(row, identityKeys, label);
    return {
      ref: `${ADAPTER_ID}@${type}=${encodeURIComponent(identity)}`,
      text: rowSummary(row, identity)
    };
  });
}

function collectionResult(type, payload, rowKeys, identityKeys, label) {
  const rows = rowsFrom(payload, rowKeys, label);
  const result = {
    type,
    data: { items: buildItems(rows, type, identityKeys, label) }
  };
  const next = nextCursorFrom(payload);
  if (next) {
    result.links = {
      next: {
        ref: `${ADAPTER_ID}@${type}?cursor=${encodeURIComponent(next)}`,
        text: '下一页'
      }
    };
  }
  return result;
}

async function resolveDatabase(name, ctx) {
  const payload = await callData('get_database', { name }, ctx);
  const record = singleRecord(payload, ['database', 'item'], '数据库');
  return { type: 'database', data: record };
}

async function resolveDeployment(id, ctx) {
  const payload = await callData('get_deployment', { id }, ctx);
  const record = singleRecord(payload, ['deployment', 'item'], '部署');
  return { type: 'deployment', data: record };
}

async function resolveDatabases(cursor, ctx) {
  const args = cursor ? { cursor } : {};
  const payload = await callData('list_databases', args, ctx);
  return collectionResult('databases', payload, ['databases', 'items'], ['name', 'database'], '数据库');
}

async function resolveDeployments(cursor, ctx) {
  const args = cursor ? { cursor } : {};
  const payload = await callData('list_deployments', args, ctx);
  return collectionResult('deployments', payload, ['deployments', 'items'], ['id', 'deployment_id'], '部署');
}

function collectionCursor(address, name) {
  const match = new RegExp(`^${name}(?:\\?cursor=([^&]*))?$`).exec(address);
  if (!match) return null;
  return match[1] === undefined || match[1] === '' ? '' : decodePart(match[1]);
}

export async function resolve(address, _options, ctx) {
  const database = /^database=(.+)$/.exec(address);
  if (database) return resolveDatabase(decodePart(database[1]), ctx);

  const deployment = /^deployment=(.+)$/.exec(address);
  if (deployment) return resolveDeployment(decodePart(deployment[1]), ctx);

  const databaseCursor = collectionCursor(address, 'databases');
  if (databaseCursor !== null) return resolveDatabases(databaseCursor, ctx);

  const deploymentCursor = collectionCursor(address, 'deployments');
  if (deploymentCursor !== null) return resolveDeployments(deploymentCursor, ctx);

  throw invalidRef(`未知地址：${address}`);
}
