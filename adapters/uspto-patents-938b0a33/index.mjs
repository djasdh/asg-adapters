const ADAPTER = 'uspto-patents-938b0a33';
const PREFIX = `${ADAPTER}@`;

const SOURCE = {
  search: 'uspto_patents_938b0a33_patent_search',
  read: 'uspto_patents_938b0a33_read_patent',
  portfolio: 'uspto_patents_938b0a33_assignee_portfolio',
  citation: 'uspto_patents_938b0a33_citation_graph',
};

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  throw error;
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function describeError(error) {
  if (typeof error === 'string') return error || '上游读取失败';
  if (!error || typeof error !== 'object') return '上游读取失败';
  const parts = [error.message, error.code, error.text, error.error && error.error.message]
    .filter((value) => typeof value === 'string' && value);
  return parts.join(' ') || '上游读取失败';
}

function errorCode(message) {
  if (/tier|premium|subscription|unauthor|forbidden|bearer|api[_ -]?key|\bauth(?:entication|orization)?\b|\b(401|403)\b|\b(team|pro)\b/i.test(message)) {
    return 'OBJECT_AUTH_REQUIRED';
  }
  if (/not found|no patent|unknown patent|invalid patent|\b404\b/i.test(message)) {
    return 'OBJECT_NOT_FOUND';
  }
  return 'OBJECT_UPSTREAM_ERROR';
}

function asAdapterError(error) {
  if (error && typeof error.code === 'string' && error.code.startsWith('OBJECT_')) return error;
  const message = describeError(error);
  const mapped = new Error(message);
  mapped.code = errorCode(message);
  return mapped;
}

function textOf(result) {
  if (!result || !Array.isArray(result.content)) return '';
  return result.content
    .map((part) => (part && part.type === 'text' && typeof part.text === 'string' ? part.text : ''))
    .filter(Boolean)
    .join('\n');
}

function requirePayload(result) {
  if (!isRecord(result)) fail('OBJECT_UPSTREAM_ERROR', '上游返回空响应');
  if (result.isError) {
    const message = textOf(result) || '上游返回错误';
    fail(errorCode(message), message);
  }
  if (result.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }
  const text = textOf(result);
  if (!text) fail('OBJECT_UPSTREAM_ERROR', '上游响应没有可解析内容');
  try {
    return JSON.parse(text);
  } catch {
    fail('OBJECT_UPSTREAM_ERROR', '上游返回了非 JSON 文本');
  }
}

async function callTool(ctx, source, args) {
  let result;
  try {
    result = await ctx.mcp.call(source, args);
  } catch (error) {
    throw asAdapterError(error);
  }
  return requirePayload(result);
}

function ensureActive(signal) {
  if (signal && signal.aborted) fail('OBJECT_ABORTED', '读取已取消');
}

function pick(record, keys) {
  for (const key of keys) {
    if (record[key] !== undefined && record[key] !== null) return record[key];
  }
  return undefined;
}

function nameOf(value) {
  if (typeof value === 'string') return value;
  if (!isRecord(value)) return '';
  const name = pick(value, ['name', 'assignee_name', 'organization', 'assignee_organization']);
  return typeof name === 'string' ? name : '';
}

function listNames(value) {
  if (Array.isArray(value)) return value.map(nameOf).filter(Boolean).join(', ');
  return nameOf(value);
}

function oneLine(value) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

function truncate(value, max) {
  return value.length <= max ? value : `${value.slice(0, max - 1)}…`;
}

function normalizePatent(value) {
  let raw = value;
  if (typeof raw === 'number' && Number.isFinite(raw)) raw = String(Math.trunc(raw));
  if (typeof raw !== 'string') return '';
  raw = raw.trim().toUpperCase().replace(/[,\s]+/g, '');
  if (raw.startsWith('US')) raw = raw.slice(2);
  if (!/^\d{1,12}$/.test(raw)) return '';
  return raw.replace(/^0+(?=\d)/, '');
}

function patentIdFromRecord(record) {
  if (!isRecord(record)) return '';
  for (const key of ['patent_number', 'patentNumber', 'patent_id', 'patentId', 'patent_num', 'number']) {
    const number = normalizePatent(record[key]);
    if (number) return number;
  }
  return '';
}

function patentText(record, number) {
  const title = oneLine(pick(record, ['title', 'patent_title']));
  const date = oneLine(pick(record, ['date', 'patent_date']));
  const assignees = oneLine(listNames(pick(record, ['assignees', 'assignee', 'assignee_organization'])));
  const abstract = oneLine(pick(record, ['abstract', 'patent_abstract']));
  const parts = [];
  if (title) parts.push(title);
  if (date) parts.push(date);
  if (assignees) parts.push(`受让人: ${assignees}`);
  if (abstract) parts.push(`摘要: ${abstract}`);
  const suffix = parts.length ? ` · ${parts.join(' · ')}` : '';
  return oneLine(`US${number}${suffix}`);
}

function localPart(address) {
  const raw = typeof address === 'string' ? address.trim() : '';
  if (raw.startsWith(PREFIX)) return raw.slice(PREFIX.length);
  return raw;
}

function parseCitation(local) {
  const match = /^citation=([^:]+)(?::(backward|forward|both))?(?::([12]))?$/.exec(local);
  if (!match) return null;
  const number = normalizePatent(match[1]);
  if (!number) return null;
  return {
    number,
    direction: match[2] || 'backward',
    depth: match[3] ? Number(match[3]) : 1,
  };
}

async function resolvePatent(local, signal, ctx) {
  const match = /^patent=(.+)$/.exec(local);
  const number = match ? normalizePatent(match[1]) : '';
  if (!number) fail('OBJECT_INVALID_REF', '无效的专利地址');
  ensureActive(signal);
  const data = await callTool(ctx, SOURCE.read, { patent_number: number });
  ensureActive(signal);
  if (!isRecord(data) || Object.keys(data).length === 0) {
    fail('OBJECT_NOT_FOUND', '未找到该专利记录');
  }
  return { type: 'patent', data };
}

async function resolvePortfolio(local, signal, ctx) {
  const match = /^portfolio=(.+)$/.exec(local);
  const assignee = match ? match[1].trim() : '';
  if (!assignee || /[\r\n]/.test(assignee)) fail('OBJECT_INVALID_REF', '无效的受让人组合地址');
  ensureActive(signal);
  const data = await callTool(ctx, SOURCE.portfolio, { assignee, limit: 5000 });
  ensureActive(signal);
  if (!isRecord(data) || !Array.isArray(data.patents)) {
    fail('OBJECT_UPSTREAM_ERROR', '上游组合响应缺少 patents 数组');
  }
  return { type: 'portfolio', data };
}

async function resolveCitation(local, signal, ctx) {
  const spec = parseCitation(local);
  if (!spec) fail('OBJECT_INVALID_REF', '无效的引用图地址');
  ensureActive(signal);
  const data = await callTool(ctx, SOURCE.citation, {
    patent_number: spec.number,
    direction: spec.direction,
    depth: spec.depth,
  });
  ensureActive(signal);
  if (!isRecord(data) || !Array.isArray(data.nodes) || !Array.isArray(data.edges)) {
    fail('OBJECT_UPSTREAM_ERROR', '上游引用图响应缺少 nodes 或 edges 数组');
  }
  return { type: 'citation', data };
}

export async function resolve(address, options, ctx) {
  const local = localPart(address);
  const signal = options && options.signal;
  if (local.startsWith('patent=')) return resolvePatent(local, signal, ctx);
  if (local.startsWith('portfolio=')) return resolvePortfolio(local, signal, ctx);
  if (local.startsWith('citation=')) return resolveCitation(local, signal, ctx);
  fail('OBJECT_INVALID_REF', '未知对象地址');
}

function queryText(query) {
  return typeof query === 'string' ? query.trim() : '';
}

function isCancelled(signal) {
  return Boolean(signal && signal.aborted);
}

function searchLimit(options) {
  const raw = Number(options && options.recallLimit);
  if (!Number.isFinite(raw) || raw <= 0) return 20;
  return Math.min(100, Math.max(1, Math.floor(raw)));
}

function patentsFrom(data) {
  if (!isRecord(data) || !Array.isArray(data.patents)) {
    fail('OBJECT_UPSTREAM_ERROR', '上游检索响应缺少 patents 数组');
  }
  return data.patents;
}

function collectSearchResults(patents, limit) {
  const results = [];
  const seen = new Set();
  for (const patent of patents) {
    if (results.length >= limit) break;
    const number = patentIdFromRecord(patent);
    if (!number || seen.has(number)) continue;
    seen.add(number);
    results.push({
      ref: `${PREFIX}patent=${number}`,
      text: truncate(patentText(patent, number), 1200),
    });
  }
  return results;
}

function searchFailure(started, message) {
  return { ok: false, latencyMs: Date.now() - started, error: { kind: 'api', message } };
}

async function fetchSearchResults(query, options, ctx) {
  const limit = searchLimit(options);
  const data = await callTool(ctx, SOURCE.search, { query, limit });
  const patents = patentsFrom(data);
  if (isCancelled(options && options.signal)) return null;
  const results = collectSearchResults(patents, limit);
  if (patents.length > 0 && results.length === 0) {
    fail('OBJECT_UPSTREAM_ERROR', '上游检索结果缺少可识别的专利号');
  }
  return results;
}

async function runSearch(query, options, ctx) {
  const started = Date.now();
  const text = queryText(query);
  if (!text) return searchFailure(started, '检索词不能为空');
  if (isCancelled(options && options.signal)) return searchFailure(started, '检索已取消');
  try {
    const results = await fetchSearchResults(text, options, ctx);
    if (results === null) return searchFailure(started, '检索已取消');
    return { ok: true, latencyMs: Date.now() - started, results };
  } catch (error) {
    return searchFailure(started, describeError(error));
  }
}

export const engine = {
  id: `gateway.search:${ADAPTER}`,
  group: 'gateway.search',
  name: ADAPTER,
  displayName: 'USPTO 专利检索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['lithium ion battery separator', 'autonomous vehicle lidar'],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      return runSearch(query, options, ctx);
    },
  },
};
