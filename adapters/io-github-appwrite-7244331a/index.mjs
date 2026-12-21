const ADAPTER = 'io-github-appwrite-7244331a';
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,35}$/;
const PAGE_SIZE = 5;
const SCAN_LIMIT = 25;

function invalidRef(message) {
  const error = new Error(message);
  error.code = 'OBJECT_INVALID_REF';
  throw error;
}

function truncatedError() {
  const error = new Error('上游结果超过 4000 字符并以资源摘要返回，当前只读工具无法读取完整内容');
  error.code = 'UPSTREAM_RESPONSE_TRUNCATED';
  return error;
}

function oneLine(value, fallback = '') {
  return String(value ?? fallback).replace(/\s+/g, ' ').trim();
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function textOfResult(result) {
  const content = result && Array.isArray(result.content) ? result.content : [];
  return content
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n');
}

function throwUpstream(result) {
  const message = oneLine(textOfResult(result)) || 'Appwrite 上游调用失败';
  const error = new Error(message.slice(0, 500));
  if (/code=404\b/.test(message)) {
    error.code = 'OBJECT_NOT_FOUND';
  } else if (/code=40[13]\b|No Appwrite project|not configured|unauthori[sz]ed|forbidden/i.test(message)) {
    error.code = 'OBJECT_AUTH_REQUIRED';
  }
  throw error;
}

function parsePayload(result) {
  if (isPlainObject(result && result.structuredContent)) {
    return result.structuredContent;
  }
  const text = textOfResult(result).trim();
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    if (text.includes('appwrite://operator/results/')) throw truncatedError();
    throw new Error('无法解析 Appwrite 上游 JSON 响应');
  }
}

async function callRead(tool, args, ctx) {
  if (!ctx || !ctx.mcp || typeof ctx.mcp.call !== 'function') {
    throw new Error('缺少 MCP 上下文');
  }
  const result = await ctx.mcp.call(tool, args);
  if (!result || result.isError) throwUpstream(result);
  return parsePayload(result);
}

function assertDocument(value, what) {
  if (!isPlainObject(value)) throw new Error(`${what}响应不是对象`);
  if (typeof value.$id !== 'string' || !value.$id) throw new Error(`${what}响应缺少 $id`);
  return value;
}

function assertList(value, key, what) {
  if (!isPlainObject(value) || !Array.isArray(value[key])) {
    throw new Error(`${what}响应缺少 ${key} 数组`);
  }
  return value[key];
}

function validId(id, label) {
  if (typeof id !== 'string' || !ID_RE.test(id)) {
    throw new Error(`${label}响应中的 ID 无效`);
  }
  return id;
}

function decodeId(raw, label) {
  let id;
  try {
    id = decodeURIComponent(raw);
  } catch {
    invalidRef(`${label} ID 编码无效`);
  }
  if (!ID_RE.test(id)) invalidRef(`${label} ID 格式无效`);
  return id;
}

function listQueries(offset, limit) {
  return [
    JSON.stringify({ method: 'limit', values: [limit] }),
    JSON.stringify({ method: 'offset', values: [offset] })
  ];
}

function pageTotal(data) {
  const total = Number(data.total);
  return Number.isFinite(total) && total >= 0 ? total : null;
}

function hasNextPage(total, offset, count, limit) {
  if (count < limit) return false;
  return total === null ? true : offset + count < total;
}

function pagedLinks(base, offset, count, next) {
  const links = {};
  if (offset > 0) {
    const prev = Math.max(0, offset - PAGE_SIZE);
    links.prev = { ref: `${ADAPTER}@${base}?offset=${prev}`, text: '上一页' };
  }
  if (next) {
    links.next = { ref: `${ADAPTER}@${base}?offset=${offset + count}`, text: '下一页' };
  }
  return links;
}

function databaseRef(doc) {
  const id = validId(doc.$id, '数据库');
  const name = oneLine(doc.name);
  return {
    ref: `${ADAPTER}@database=${encodeURIComponent(id)}`,
    text: name && name !== id ? `${name} (${id})` : id
  };
}

function deploymentRef(kind, ownerId, doc) {
  const id = validId(doc.$id, '部署');
  const status = oneLine(doc.status);
  return {
    ref: `${ADAPTER}@deployment=${kind}/${encodeURIComponent(ownerId)}/${encodeURIComponent(id)}`,
    text: status ? `部署 ${id} · ${status}` : `部署 ${id}`
  };
}

async function fetchDatabases(offset, limit, ctx) {
  const data = await callRead('tablesdb_list', { queries: listQueries(offset, limit) }, ctx);
  const docs = assertList(data, 'databases', '数据库列表');
  return { docs, total: pageTotal(data) };
}

async function readDatabase(id, ctx) {
  const data = await callRead('tablesdb_get', { database_id: id }, ctx);
  return assertDocument(data, '数据库');
}

async function readDeployment(kind, ownerId, deploymentId, ctx) {
  const tool = kind === 'function' ? 'functions_get_deployment' : 'sites_get_deployment';
  const ownerKey = kind === 'function' ? 'function_id' : 'site_id';
  const data = await callRead(tool, { [ownerKey]: ownerId, deployment_id: deploymentId }, ctx);
  return assertDocument(data, '部署');
}

async function fetchDeployments(kind, ownerId, offset, ctx) {
  const tool = kind === 'function' ? 'functions_list_deployments' : 'sites_list_deployments';
  const ownerKey = kind === 'function' ? 'function_id' : 'site_id';
  const args = { [ownerKey]: ownerId, queries: listQueries(offset, PAGE_SIZE) };
  const data = await callRead(tool, args, ctx);
  const docs = assertList(data, 'deployments', '部署列表');
  return { docs, total: pageTotal(data) };
}

async function resolveDatabases(offset, ctx) {
  const { docs, total } = await fetchDatabases(offset, PAGE_SIZE, ctx);
  const next = hasNextPage(total, offset, docs.length, PAGE_SIZE);
  return {
    type: 'databases',
    data: {
      items: docs.map(databaseRef),
      total: total === null ? offset + docs.length : total
    },
    links: pagedLinks('databases', offset, docs.length, next)
  };
}

async function resolveDeployments(kind, ownerId, offset, ctx) {
  const { docs, total } = await fetchDeployments(kind, ownerId, offset, ctx);
  const base = `deployments=${kind}/${encodeURIComponent(ownerId)}`;
  const next = hasNextPage(total, offset, docs.length, PAGE_SIZE);
  return {
    type: 'deployments',
    data: {
      items: docs.map((doc) => deploymentRef(kind, ownerId, doc)),
      total: total === null ? offset + docs.length : total
    },
    links: pagedLinks(base, offset, docs.length, next)
  };
}

async function resolveDatabase(address, ctx) {
  const match = /^database=(.+)$/.exec(address);
  if (!match) invalidRef('数据库地址格式无效');
  const id = decodeId(match[1], '数据库');
  const data = await readDatabase(id, ctx);
  return {
    type: 'database',
    data,
    links: {
      collection: { ref: `${ADAPTER}@databases`, text: '数据库列表' }
    }
  };
}

async function resolveDatabasesAddress(address, ctx) {
  const match = /^databases(?:\?offset=(\d+))?$/.exec(address);
  if (!match) invalidRef('数据库列表地址格式无效');
  return resolveDatabases(match[1] ? Number(match[1]) : 0, ctx);
}

async function resolveDeployment(address, ctx) {
  const match = /^deployment=(function|site)\/([^/]+)\/([^/]+)$/.exec(address);
  if (!match) invalidRef('部署地址格式无效');
  const kind = match[1];
  const ownerId = decodeId(match[2], '归属');
  const deploymentId = decodeId(match[3], '部署');
  const data = await readDeployment(kind, ownerId, deploymentId, ctx);
  const collection = `deployments=${kind}/${encodeURIComponent(ownerId)}`;
  return {
    type: 'deployment',
    data,
    links: {
      collection: { ref: `${ADAPTER}@${collection}`, text: '同归属部署列表' }
    }
  };
}

async function resolveDeploymentsAddress(address, ctx) {
  const match = /^deployments=(function|site)\/([^/?]+)(?:\?offset=(\d+))?$/.exec(address);
  if (!match) invalidRef('部署列表地址格式无效');
  const kind = match[1];
  const ownerId = decodeId(match[2], '归属');
  return resolveDeployments(kind, ownerId, match[3] ? Number(match[3]) : 0, ctx);
}

export async function resolve(address, _meta, ctx) {
  if (typeof address !== 'string' || !address) invalidRef('未知地址');
  if (address.startsWith('database=')) return resolveDatabase(address, ctx);
  if (address.startsWith('databases')) return resolveDatabasesAddress(address, ctx);
  if (address.startsWith('deployment=')) return resolveDeployment(address, ctx);
  if (address.startsWith('deployments=')) return resolveDeploymentsAddress(address, ctx);
  invalidRef('未知地址');
}

function databaseMatches(doc, needle) {
  const name = oneLine(doc.name).toLowerCase();
  const id = String(doc.$id || '').toLowerCase();
  return name.includes(needle) || id.includes(needle);
}

function collectMatches(docs, needle, recall, out) {
  for (const doc of docs) {
    if (out.length >= recall) return;
    if (databaseMatches(doc, needle)) out.push(databaseRef(doc));
  }
}

function scanDone(docs, total, offset, out, recall) {
  if (out.length >= recall) return true;
  if (docs.length < PAGE_SIZE) return true;
  return total !== null && offset >= total;
}

async function searchDatabaseRefs(query, recall, ctx) {
  const needle = oneLine(query).toLowerCase();
  if (!needle) return [];
  const out = [];
  let offset = 0;
  while (offset < SCAN_LIMIT && out.length < recall) {
    const { docs, total } = await fetchDatabases(offset, PAGE_SIZE, ctx);
    collectMatches(docs, needle, recall, out);
    offset += docs.length || PAGE_SIZE;
    if (scanDone(docs, total, offset, out, recall)) break;
  }
  return out.slice(0, recall);
}

export const engine = {
  id: 'gateway.search:io-github-appwrite-7244331a',
  group: 'gateway.search',
  name: 'io-github-appwrite-7244331a',
  displayName: 'Appwrite 数据库',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['users', 'auth-db']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const requested = Number(options && options.recallLimit) || 5;
        const recall = Math.max(1, Math.min(requested, 20));
        const results = await searchDatabaseRefs(query, recall, ctx);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: {
            kind: 'api',
            message: oneLine(error && error.message) || '搜索失败'
          }
        };
      }
    }
  }
};
