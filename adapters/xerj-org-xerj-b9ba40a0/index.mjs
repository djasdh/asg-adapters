const ADAPTER = 'xerj-org-xerj-b9ba40a0';
const TOOL = 'xerj_batch_search';
const MAX_TOKENS = 1000000;

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function oneLine(value, max = 500) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

function decodeRefPart(raw, label) {
  try {
    return decodeURIComponent(raw);
  } catch {
    throw fail(`地址中的${label}编码无效`, 'OBJECT_INVALID_REF');
  }
}

function parseDocumentRef(address) {
  const text = typeof address === 'string' ? address : '';
  const match = /^document=([^/]+)\/(.+)$/.exec(text);
  if (!match) throw fail('未知地址，应为 document=<index>/<id>', 'OBJECT_INVALID_REF');
  const index = decodeRefPart(match[1], '索引名');
  const id = decodeRefPart(match[2], '文档 ID');
  if (!index || !id) throw fail('文档地址不完整', 'OBJECT_INVALID_REF');
  return { index, id };
}

function documentRef(index, id) {
  return `${ADAPTER}@document=${encodeURIComponent(index)}/${encodeURIComponent(id)}`;
}

function readResult(result) {
  if (result?.isError) {
    const message = result?.content?.find?.((part) => part?.type === 'text')?.text;
    throw new Error(oneLine(message || '上游 MCP 工具返回错误', 500));
  }
  if (result?.structuredContent != null) return result.structuredContent;
  const text = result?.content?.find?.((part) => part?.type === 'text')?.text;
  if (typeof text !== 'string' || !text) throw new Error('上游 MCP 响应缺少文本内容');
  return JSON.parse(text);
}

async function callBatch(args, ctx) {
  const result = await ctx.mcp.call(TOOL, args);
  return readResult(result);
}

function firstRow(payload) {
  if (!payload || !Array.isArray(payload.results) || payload.results.length !== 1) {
    throw new Error('上游批量检索响应格式不符合预期');
  }
  return payload.results[0];
}

function exactQuery(id) {
  return [{ key: 'document', identifier: id, field: '_id' }];
}

function normalizeDocument(entry, index, id) {
  if (!entry?.hit || typeof entry.hit !== 'object') return null;
  const hit = entry.hit;
  const hitIndex = hit._index ?? entry.citation?._index;
  const hitId = hit._id ?? entry.citation?._id;
  if (String(hitId) !== id || String(hitIndex) !== index) return null;
  const source = hit._source;
  if (!source || typeof source !== 'object' || Array.isArray(source)) {
    throw new Error('上游文档缺少对象类型的 _source');
  }
  return {
    index: String(hitIndex),
    id: String(hitId),
    source,
    citation: entry.citation ?? { _index: String(hitIndex), _id: String(hitId) }
  };
}

function findDocument(row, index, id) {
  if (row.status !== 'hits') return null;
  const entries = Array.isArray(row.hits) ? row.hits : [];
  const matches = entries
    .map((entry) => normalizeDocument(entry, index, id))
    .filter(Boolean);
  if (matches.length > 1) throw new Error('上游为同一文档返回了多条重复命中');
  return matches[0] ?? null;
}

export async function resolve(address, _options, ctx) {
  const { index, id } = parseDocumentRef(address);
  const payload = await callBatch({
    index,
    size: 1,
    max_tokens: MAX_TOKENS,
    queries: exactQuery(id)
  }, ctx);
  const row = firstRow(payload);
  if (row?.status === 'error') {
    throw new Error(`上游查询失败: ${oneLine(row.error ?? '未知错误', 300)}`);
  }
  if (row?.status !== 'hits' && row?.status !== 'abstain') {
    throw new Error(`未知的上游结果状态: ${oneLine(row?.status ?? '', 80)}`);
  }
  const data = findDocument(row, index, id);
  if (!data) throw fail('未找到指定文档', 'OBJECT_NOT_FOUND');
  return { type: 'document', data };
}

function normalizeLimit(value) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return 10;
  return Math.max(1, Math.min(100, Math.trunc(parsed)));
}

function chooseSnippet(source) {
  const title = oneLine(source.title ?? source.name ?? source.headline, 160);
  const body = oneLine(
    source.snippet ?? source.summary ?? source.description ?? source.body ?? source.text,
    300
  );
  if (title && body) return `${title} — ${body}`;
  return title || body || oneLine(source.id ?? source._id, 160);
}

function candidateFromEntry(entry) {
  const hit = entry?.hit;
  if (!hit || typeof hit !== 'object') return null;
  const index = hit._index ?? entry.citation?._index;
  const id = hit._id ?? entry.citation?._id;
  if (!index || !id) return null;
  const source = hit._source && typeof hit._source === 'object' ? hit._source : {};
  const text = oneLine(`${index}/${id}: ${chooseSnippet(source)}`, 800);
  return { ref: documentRef(String(index), String(id)), text };
}

function rowsToCandidates(row) {
  if (row?.status === 'abstain') return [];
  if (row?.status === 'error') {
    throw new Error(`上游查询失败: ${oneLine(row.error ?? '未知错误', 300)}`);
  }
  if (row?.status !== 'hits') {
    throw new Error(`未知的上游结果状态: ${oneLine(row?.status ?? '', 80)}`);
  }
  if (!Array.isArray(row.hits)) throw new Error('上游 hits 字段格式不符合预期');
  return row.hits.map(candidateFromEntry).filter(Boolean);
}

function searchError(started, error) {
  return {
    ok: false,
    latencyMs: Date.now() - started,
    error: { kind: 'api', message: oneLine(error?.message ?? String(error), 500) }
  };
}

async function search(query, options, ctx) {
  const started = Date.now();
  try {
    if (typeof query !== 'string' || !query.trim()) {
      throw new Error('query 必须是非空字符串');
    }
    if (options?.signal?.aborted) throw new Error('检索已取消');
    const index = typeof options?.index === 'string' && options.index.trim()
      ? options.index.trim()
      : '*';
    const payload = await callBatch({
      index,
      size: normalizeLimit(options?.recallLimit),
      max_tokens: MAX_TOKENS,
      queries: [{ key: 'q', query: query.trim() }]
    }, ctx);
    const results = rowsToCandidates(firstRow(payload));
    return { ok: true, latencyMs: Date.now() - started, results };
  } catch (error) {
    return searchError(started, error);
  }
}

export const engine = {
  id: `gateway.search:${ADAPTER}`,
  group: 'gateway.search',
  name: ADAPTER,
  displayName: 'XERJ 文档检索',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: ['RUSTSEC-2021-0003', 'buffer overflow advisory']
  }],
  runtime: { kind: 'search', search }
};
