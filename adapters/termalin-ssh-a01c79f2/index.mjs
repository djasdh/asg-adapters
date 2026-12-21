const ADAPTER_ID = 'termalin-ssh-a01c79f2';
const DEFAULT_HOURS = 6;
const MAX_HOURS = 720;
const ENGINES = new Set(['postgres', 'mysql', 'redis', 'mongodb', 'sqlite']);
const SQL_ENGINES = new Set(['postgres', 'mysql', 'sqlite']);
const HOST_ID_KEYS = ['id', 'host', 'name', 'server'];
const AUTH_RE = /oauth|unauthor|not authori|authentic|api[\s_-]?key|bearer|token|401|403|forbidden|sign[\s-]?in|login/i;

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  throw error;
}

function invalidRef() {
  fail('地址不是受支持的 Termalin 对象引用', 'OBJECT_INVALID_REF');
}

function isAuthMessage(message) {
  return AUTH_RE.test(message);
}

function mapError(error) {
  if (error && typeof error.code === 'string' && error.code.startsWith('OBJECT_')) return error;
  const message = String(error?.message || error || '上游读取失败');
  if (isAuthMessage(message)) return Object.assign(new Error('需要有效的 Termalin 凭据：' + message), { code: 'OBJECT_AUTH_REQUIRED' });
  return Object.assign(new Error('上游读取失败：' + message), { code: 'OBJECT_UPSTREAM_ERROR' });
}

function contentText(result) {
  const parts = Array.isArray(result?.content) ? result.content : [];
  return parts.map(part => (part && typeof part.text === 'string' ? part.text : '')).filter(Boolean).join('\n');
}

function parseResult(result) {
  if (result && result.structuredContent !== undefined) return { value: result.structuredContent, text: '' };
  const text = contentText(result);
  if (!text) fail('上游返回空响应', 'OBJECT_UPSTREAM_ERROR');
  try {
    return { value: JSON.parse(text), text: '' };
  } catch {
    return { value: null, text };
  }
}

async function invoke(ctx, tool, args) {
  let result;
  try {
    result = await ctx.mcp.call(tool, args);
  } catch (error) {
    throw mapError(error);
  }
  if (result?.isError) throw mapError(new Error(contentText(result) || '上游工具返回错误'));
  return parseResult(result);
}

function normalizeList(value, keys) {
  if (Array.isArray(value)) return value;
  if (value && typeof value === 'object') {
    for (const key of keys) {
      if (Array.isArray(value[key])) return value[key];
    }
  }
  return null;
}

function hostsOf(value) {
  const hosts = normalizeList(value, ['hosts', 'servers', 'items', 'data']);
  if (!hosts) fail('无法识别 hosts_list 响应', 'OBJECT_UPSTREAM_ERROR');
  return hosts;
}

function pickField(object, keys) {
  for (const key of keys) {
    if (object[key] !== undefined && object[key] !== null) return object[key];
  }
  return undefined;
}

function hostToken(host) {
  if (!host || typeof host !== 'object') return null;
  const raw = pickField(host, HOST_ID_KEYS);
  if (raw === undefined || raw === null) return null;
  const token = String(raw);
  return /^[^\s?]+$/.test(token) ? token : null;
}

function hostLabel(host) {
  const raw = pickField(host, ['name', 'label', 'id', 'host']);
  return String(raw ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
}

function singleLine(value) {
  try {
    return JSON.stringify(value).replace(/\s+/g, ' ').trim();
  } catch {
    return '';
  }
}

function hostResult(host) {
  const token = hostToken(host);
  if (!token) return null;
  const text = singleLine(host).slice(0, 500) || hostLabel(host) || token;
  return { ref: `${ADAPTER_ID}@metric=${token}`, text };
}

function matchesHost(host, terms) {
  if (!terms.length) return true;
  const haystack = singleLine(host).toLowerCase();
  return terms.every(term => haystack.includes(term));
}

function clampInt(value, fallback, min, max) {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

async function searchHosts(query, options, ctx) {
  const started = Date.now();
  try {
    const parsed = await invoke(ctx, 'hosts_list', {});
    const hosts = hostsOf(parsed.value);
    const terms = String(query ?? '').toLowerCase().split(/\s+/).filter(Boolean);
    const limit = clampInt(options?.recallLimit, 10, 1, 50);
    const results = hosts.filter(host => matchesHost(host, terms)).map(hostResult).filter(Boolean).slice(0, limit);
    return { ok: true, latencyMs: Date.now() - started, results };
  } catch (error) {
    return { ok: false, latencyMs: Date.now() - started, error: { kind: 'api', message: error.message } };
  }
}

export const engine = {
  id: `gateway.search:${ADAPTER_ID}`,
  group: 'gateway.search',
  name: ADAPTER_ID,
  displayName: 'Termalin 服务器',
  capabilities: () => [{ category: 'general', requiresQuery: true, examples: ['prod'] }],
  runtime: { kind: 'search', search: searchHosts }
};

export async function resolve(address, _meta, ctx) {
  if (typeof address !== 'string') invalidRef();
  if (address.startsWith('metric=')) return resolveMetric(address, ctx);
  if (address.startsWith('database=')) return resolveDatabase(address, ctx);
  if (address.startsWith('table=')) return resolveTable(address, ctx);
  if (address.startsWith('file=')) return resolveFile(address, ctx);
  if (address.startsWith('directory=')) return resolveDirectory(address, ctx);
  invalidRef();
}

async function resolveMetric(address, ctx) {
  const match = /^metric=([^?]+)(?:\?hours=(\d{1,4}))?$/.exec(address);
  if (!match) invalidRef();
  const host = match[1];
  const hours = clampInt(match[2], DEFAULT_HOURS, 1, MAX_HOURS);
  const args = { host };
  if (match[2]) args.hours = hours;
  const parsed = await invoke(ctx, 'server_metrics', args);
  return { type: 'metric', data: { host, hours, metrics: parsed.value ?? parsed.text } };
}

async function resolveDatabase(address, ctx) {
  const match = /^database=([^/]+)\/([^/]+)\/([^/?]+)$/.exec(address);
  if (!match) invalidRef();
  const host = match[1];
  const engineName = match[2].toLowerCase();
  const database = match[3];
  if (!ENGINES.has(engineName)) invalidRef();
  const parsed = await invoke(ctx, 'data_tables', { host, engine: engineName, database });
  const tables = normalizeList(parsed.value, ['tables', 'items', 'result', 'results']);
  if (!tables) fail('无法识别 data_tables 响应', 'OBJECT_UPSTREAM_ERROR');
  return { type: 'database', data: { host, engine: engineName, database, tables } };
}

function quoteIdent(engineName, identifier) {
  return engineName === 'mysql' ? `\`${identifier}\`` : `"${identifier}"`;
}

function tableLink(host, engineName, database, table, limit, offset, rowCount) {
  if (rowCount < limit) return null;
  const nextOffset = offset + limit;
  return {
    ref: `${ADAPTER_ID}@table=${host}/${engineName}/${database}/${table}?limit=${limit}&offset=${nextOffset}`,
    text: `下一页 ${table}（offset ${nextOffset}）`
  };
}

async function resolveTable(address, ctx) {
  const match = /^table=([^/]+)\/([^/]+)\/([^/]+)\/([^/?]+)(?:\?(.*))?$/.exec(address);
  if (!match) invalidRef();
  const host = match[1];
  const engineName = match[2].toLowerCase();
  const database = match[3];
  const table = match[4];
  if (!SQL_ENGINES.has(engineName) || !/^[A-Za-z_][A-Za-z0-9_$]*$/.test(table)) invalidRef();
  const params = new URLSearchParams(match[5]);
  const limit = clampInt(params.get('limit'), 50, 1, 500);
  const offset = clampInt(params.get('offset'), 0, 0, 1000000);
  const query = `SELECT * FROM ${quoteIdent(engineName, table)} LIMIT ${limit} OFFSET ${offset}`;
  const parsed = await invoke(ctx, 'data_query', { host, engine: engineName, database, query, allowWrites: false });
  const rows = normalizeList(parsed.value, ['rows', 'items', 'records', 'result', 'results']);
  if (!rows) fail('无法识别 data_query 响应', 'OBJECT_UPSTREAM_ERROR');
  const result = { type: 'table', data: { host, engine: engineName, database, table, limit, offset, rows } };
  const next = tableLink(host, engineName, database, table, limit, offset, rows.length);
  if (next) result.links = { next };
  return result;
}

function stringField(value, keys) {
  if (!value || typeof value !== 'object') return null;
  for (const key of keys) {
    if (typeof value[key] === 'string') return value[key];
  }
  return null;
}

function pickContent(parsed) {
  if (parsed.text) return parsed.text;
  if (typeof parsed.value === 'string') return parsed.value;
  return stringField(parsed.value, ['content', 'text', 'data']);
}

async function resolveFile(address, ctx) {
  const match = /^file=([^:]+):(\/\S*)$/.exec(address);
  if (!match) invalidRef();
  const host = match[1];
  const path = match[2];
  if (!path || path === '/') invalidRef();
  const parsed = await invoke(ctx, 'sftp_read', { host, path });
  const content = pickContent(parsed);
  if (content === null) fail('无法识别 sftp_read 响应', 'OBJECT_UPSTREAM_ERROR');
  return { type: 'file', data: { host, path, content } };
}

function joinPath(dir, name) {
  return dir.endsWith('/') ? dir + name : `${dir}/${name}`;
}

function entryName(entry) {
  const name = pickField(entry, ['name', 'filename']);
  return typeof name === 'string' && name.length > 0 && !name.includes('/') ? name : null;
}

function entryPath(dir, entry, name) {
  if (typeof entry.path === 'string' && entry.path.startsWith('/')) return entry.path;
  return joinPath(dir, name);
}

function isDirectoryEntry(entry) {
  const kind = String(pickField(entry, ['type', 'kind']) ?? '').toLowerCase();
  return entry.isDirectory === true || entry.is_dir === true || kind === 'dir' || kind === 'directory';
}

function entryToItem(host, dir, entry) {
  if (!entry || typeof entry !== 'object') return null;
  const name = entryName(entry);
  if (!name) return null;
  const fullPath = entryPath(dir, entry, name);
  const isDir = isDirectoryEntry(entry);
  const ref = isDir ? `${ADAPTER_ID}@directory=${host}:${fullPath}` : `${ADAPTER_ID}@file=${host}:${fullPath}`;
  return { ref, text: isDir ? `${name}/` : name };
}

async function resolveDirectory(address, ctx) {
  const match = /^directory=([^:]+):(\/.*)$/.exec(address);
  if (!match) invalidRef();
  const host = match[1];
  const path = match[2];
  const parsed = await invoke(ctx, 'sftp_list', { host, path });
  const entries = normalizeList(parsed.value, ['entries', 'files', 'items', 'result', 'results']);
  if (!entries) fail('无法识别 sftp_list 响应', 'OBJECT_UPSTREAM_ERROR');
  const items = entries.map(entry => entryToItem(host, path, entry)).filter(Boolean);
  return { type: 'directory', data: { host, path, items } };
}
