const ADAPTER_ID = 'jaybird-digital-8ce2d34a';
const SOURCE = 'jaybird_search_domains';
const CANDIDATE_KEYS = ['domains', 'results', 'items', 'candidates', 'suggestions'];
const HOST_RE = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;

function fail(message, code) {
  return Object.assign(new Error(message), {code});
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function resultText(result) {
  const item = Array.isArray(result?.content)
    ? result.content.find(entry => entry && entry.type === 'text' && typeof entry.text === 'string')
    : null;
  return item ? item.text : '';
}

function parsePayload(result) {
  if (result && result.structuredContent != null) return result.structuredContent;
  const text = resultText(result);
  if (!text) throw fail('上游未返回可解析的域名结果', 'OBJECT_UPSTREAM_INVALID');
  try {
    return JSON.parse(text);
  } catch (error) {
    throw fail('上游域名结果不是有效 JSON', 'OBJECT_UPSTREAM_INVALID');
  }
}

function candidateRows(payload) {
  if (Array.isArray(payload)) return payload;
  if (isRecord(payload)) {
    for (const key of CANDIDATE_KEYS) {
      if (Array.isArray(payload[key])) return payload[key];
    }
  }
  throw fail('上游响应中没有域名候选数组', 'OBJECT_UPSTREAM_INVALID');
}

function normalizeRow(row) {
  if (!isRecord(row)) throw fail('上游域名候选不是对象', 'OBJECT_UPSTREAM_INVALID');
  let rawName = row.name;
  if (typeof rawName !== 'string') rawName = row.domain;
  if (typeof rawName !== 'string') throw fail('上游域名候选缺少名称', 'OBJECT_UPSTREAM_INVALID');
  const name = rawName.trim().toLowerCase().replace(/\.$/, '');
  if (name.length > 253 || !HOST_RE.test(name)) {
    throw fail(`上游返回了无效域名：${rawName}`, 'OBJECT_UPSTREAM_INVALID');
  }
  if (typeof row.available !== 'boolean') {
    throw fail(`上游域名候选缺少布尔可用状态：${name}`, 'OBJECT_UPSTREAM_INVALID');
  }
  return {name, available: row.available, premium: row.premium === true};
}

async function fetchDomains(query, ctx) {
  const result = await ctx.mcp.call(SOURCE, {query});
  if (result && result.isError) {
    const detail = resultText(result).replace(/\s+/g, ' ').trim().slice(0, 500);
    throw fail(detail || '上游 search_domains 返回错误', 'OBJECT_UPSTREAM_ERROR');
  }
  const payload = parsePayload(result);
  return candidateRows(payload).map(normalizeRow);
}

function normalizeQuery(query) {
  const value = typeof query === 'string' ? query.trim() : '';
  if (!value) throw fail('搜索词不能为空', 'SEARCH_INVALID_QUERY');
  return value;
}

function parseDomainAddress(address) {
  if (typeof address !== 'string' || !address.startsWith('domain=')) {
    throw fail('域名对象地址必须形如 domain=<hostname>', 'OBJECT_INVALID_REF');
  }
  const host = address.slice('domain='.length).toLowerCase();
  if (host.length > 253 || !HOST_RE.test(host)) {
    throw fail(`无效域名对象地址：${address}`, 'OBJECT_INVALID_REF');
  }
  return host;
}

function makeRef(name) {
  return `${ADAPTER_ID}@domain=${name}`;
}

function rowText(row) {
  const availability = row.available ? '可注册' : '不可注册';
  const premium = row.premium ? '｜溢价域名' : '';
  return `${row.name}｜${availability}${premium}`;
}

export async function resolve(address, {signal, version}, ctx) {
  const host = parseDomainAddress(address);
  const rows = await fetchDomains(host, ctx);
  const found = rows.find(row => row.name === host);
  if (!found) {
    throw fail(`上游候选结果中未找到指定域名：${host}`, 'OBJECT_NOT_FOUND');
  }
  return {type: 'domain', data: found};
}

export const engine = {
  id: 'gateway.search:jaybird-digital',
  group: 'gateway.search',
  name: 'jaybird-digital',
  displayName: 'Jaybird Digital 域名可用性',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['harborandpine.com', 'brightcornercleaning.com', 'sanantonio bakery']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const term = normalizeQuery(query);
        const rows = await fetchDomains(term, ctx);
        const requested = options && Number.isInteger(options.recallLimit) && options.recallLimit > 0
          ? options.recallLimit
          : 12;
        const limit = Math.max(1, Math.min(rows.length, requested));
        const results = rows.slice(0, limit).map(row => ({
          ref: makeRef(row.name),
          text: rowText(row)
        }));
        return {ok: true, latencyMs: Date.now() - started, results};
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: {
            kind: 'api',
            message: error instanceof Error ? error.message : String(error)
          }
        };
      }
    }
  }
};
