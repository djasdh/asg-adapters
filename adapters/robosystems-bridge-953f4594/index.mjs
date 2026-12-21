const ADAPTER_ID = 'robosystems-bridge-953f4594';
const SOURCE = 'robosystems_list_graphs';
const COLLECTION_ADDRESS = 'collection=graphs';
const COLLECTION_REF = `${ADAPTER_ID}@${COLLECTION_ADDRESS}`;

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function contentText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  return content
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
}

function upstreamFailure(result) {
  const message = contentText(result) || 'RoboSystems 图谱列表读取失败';
  const authProblem = /api[\s_-]?key|unauthori[sz]ed|forbidden|401|403|authenticat/i.test(message);
  return fail(message, authProblem ? 'OBJECT_AUTH_REQUIRED' : undefined);
}

function readPayload(result) {
  if (result?.isError) throw upstreamFailure(result);
  if (result?.structuredContent !== undefined && result?.structuredContent !== null) {
    return result.structuredContent;
  }
  const text = contentText(result);
  if (!text) throw fail('RoboSystems 未返回图谱列表内容');
  try {
    return JSON.parse(text);
  } catch {
    throw fail('RoboSystems 返回的图谱列表不是可解析的 JSON');
  }
}

function extractRows(payload) {
  if (Array.isArray(payload)) return payload;
  const nodes = [payload, payload?.data, payload?.result];
  for (const node of nodes) {
    if (!node || typeof node !== 'object') continue;
    for (const key of ['graphs', 'items', 'results']) {
      if (Array.isArray(node[key])) return node[key];
    }
  }
  throw fail('RoboSystems 响应中缺少图谱列表');
}

function identifiersOf(graph) {
  if (typeof graph === 'string' || typeof graph === 'number') return [String(graph)];
  if (!graph || typeof graph !== 'object') return [];
  const identifiers = [];
  for (const key of ['id', 'graph_id', 'graphId', 'alias']) {
    const value = graph[key];
    if (typeof value === 'string' && value.trim()) identifiers.push(value.trim());
    else if (typeof value === 'number' && Number.isFinite(value)) identifiers.push(String(value));
  }
  return [...new Set(identifiers)];
}

function graphRef(identifier) {
  return `${ADAPTER_ID}@graph=${encodeURIComponent(identifier)}`;
}

function graphLabel(graph, fallback) {
  if (!graph || typeof graph !== 'object') return fallback;
  const parts = ['name', 'display_name', 'title', 'alias', 'description']
    .map((key) => graph[key])
    .filter((value) => typeof value === 'string' && value.trim())
    .map((value) => value.trim());
  return parts.length ? parts.join(' · ').replace(/\s+/g, ' ') : fallback;
}

async function loadGraphs(ctx) {
  const result = await ctx.mcp.call(SOURCE, {});
  return extractRows(readPayload(result));
}

async function resolveCollection(ctx) {
  const rows = await loadGraphs(ctx);
  const items = [];
  for (const graph of rows) {
    const identifier = identifiersOf(graph)[0];
    if (!identifier) continue;
    items.push({ ref: graphRef(identifier), text: graphLabel(graph, identifier) });
  }
  return { type: 'collection', data: { items } };
}

async function resolveGraph(identifier, ctx) {
  const rows = await loadGraphs(ctx);
  const graph = rows.find((row) => identifiersOf(row).includes(identifier));
  if (!graph) throw fail(`未找到 RoboSystems 图谱：${identifier}`, 'OBJECT_NOT_FOUND');
  return {
    type: 'graph',
    data: graph,
    links: {
      graphs: { ref: COLLECTION_REF, text: '全部可访问图谱' }
    }
  };
}

function parseAddress(address) {
  if (address === COLLECTION_ADDRESS) return { kind: 'collection' };
  if (typeof address !== 'string' || !address.startsWith('graph=')) {
    throw fail('未知 RoboSystems 地址', 'OBJECT_INVALID_REF');
  }
  let identifier;
  try {
    identifier = decodeURIComponent(address.slice('graph='.length));
  } catch {
    throw fail('RoboSystems 图谱标识编码无效', 'OBJECT_INVALID_REF');
  }
  if (!identifier.trim()) throw fail('RoboSystems 图谱标识为空', 'OBJECT_INVALID_REF');
  return { kind: 'graph', identifier };
}

export async function resolve(address, { signal, version }, ctx) {
  const target = parseAddress(address);
  if (target.kind === 'collection') return resolveCollection(ctx);
  return resolveGraph(target.identifier, ctx);
}
