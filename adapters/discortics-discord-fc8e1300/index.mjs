const ADAPTER = 'discortics-discord-fc8e1300';
const ID_PATTERN = /^[A-Za-z0-9_-]+$/;
const ID_KEYS = ['id', 'serverId', 'server_id', 'guildId', 'guild_id'];
const NAME_KEYS = ['name', 'serverName', 'server_name', 'guildName', 'guild_name'];

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function authLike(message) {
  return /oauth|unauth|authoriz|login|sign.?in|token|401|403/i.test(message);
}

function textOf(response) {
  if (!Array.isArray(response?.content)) return '';
  const part = response.content.find((item) => item && typeof item.text === 'string');
  return part ? part.text : '';
}

function decodeResponse(response) {
  if (response?.isError) {
    const message = textOf(response).slice(0, 500) || '未知错误';
    throw fail(`上游读取失败: ${message}`, authLike(message) ? 'OBJECT_AUTH_REQUIRED' : undefined);
  }
  if (response?.structuredContent !== undefined && response?.structuredContent !== null) {
    return response.structuredContent;
  }
  const text = textOf(response);
  if (!text) throw fail('上游未返回内容');
  try {
    return JSON.parse(text);
  } catch {
    throw fail('上游响应不是 JSON');
  }
}

async function callList(ctx) {
  let response;
  try {
    response = await ctx.mcp.call('discortics_list_servers', {});
  } catch (error) {
    const message = error?.message ? String(error.message) : String(error);
    throw fail(`上游调用失败: ${message}`, authLike(message) ? 'OBJECT_AUTH_REQUIRED' : undefined);
  }
  return decodeResponse(response);
}

function pick(object, keys) {
  for (const key of keys) {
    const value = object[key];
    if (value !== undefined && value !== null && value !== '') return value;
  }
  return undefined;
}

function normalizeServer(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw fail('上游服务器记录格式无法识别');
  }
  const id = pick(raw, ID_KEYS);
  if (id === undefined || !ID_PATTERN.test(String(id))) {
    throw fail('上游服务器记录缺少可用 ID');
  }
  const name = pick(raw, NAME_KEYS);
  return {
    ...raw,
    id: String(id),
    name: name === undefined ? `Discord 服务器 ${id}` : String(name)
  };
}

function listFrom(payload) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') {
    throw fail('上游服务器列表格式无法识别');
  }
  for (const key of ['servers', 'items', 'result']) {
    if (Array.isArray(payload[key])) return payload[key];
  }
  if (Array.isArray(payload.data)) return payload.data;
  if (payload.data && typeof payload.data === 'object') return listFrom(payload.data);
  throw fail('上游服务器列表字段无法识别');
}

async function fetchServers(ctx) {
  const payload = await callList(ctx);
  return listFrom(payload).map(normalizeServer);
}

async function resolveServer(id, ctx) {
  const servers = await fetchServers(ctx);
  const server = servers.find((item) => item.id === id);
  if (!server) throw fail(`未找到服务器 ${id}`, 'OBJECT_NOT_FOUND');
  return { type: 'server', data: server };
}

async function resolveServerList(ctx) {
  const servers = await fetchServers(ctx);
  const items = servers.map((server) => ({
    ref: `${ADAPTER}@server=${server.id}`,
    id: server.id,
    name: server.name
  }));
  return { type: 'server_list', data: { items } };
}

export async function resolve(address, options, ctx) {
  const match = /^server=([A-Za-z0-9_-]+)$/.exec(address);
  if (match) return resolveServer(match[1], ctx);
  if (address === 'server_list=all') return resolveServerList(ctx);
  throw fail('未知地址', 'OBJECT_INVALID_REF');
}
