const ADAPTER_ID = 'marklens-business-records-3367cc87';
const SEARCH_ID = `gateway.search:${ADAPTER_ID}`;
const FIND_TOOL = 'find_business_record';
const REF_RE = /^(profile|price|answer)=(.+)$/;
const LOOKUP_RE = /[.\s/]/;

const SPECS = {
  profile: { tool: 'get_verified_profile', peers: ['price', 'answer'] },
  price: { tool: 'get_live_pricing', peers: ['profile', 'answer'] },
  answer: { tool: 'get_verified_answers', peers: ['profile', 'price'] },
};
const LABELS = { profile: '企业资料', price: '公布价格', answer: '问答' };

function objectError(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function invalidRef() {
  return objectError('地址格式应为 profile=…、price=… 或 answer=…', 'OBJECT_INVALID_REF');
}

function notFound(type) {
  return objectError(`未找到可用的${LABELS[type]}记录`, 'OBJECT_NOT_FOUND');
}

function oneLine(value, max = 600) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

function isObject(value) {
  return typeof value === 'object' && value !== null;
}

function isTextBlock(block) {
  return Boolean(block && block.type === 'text' && typeof block.text === 'string' && block.text.trim());
}

function textBlocks(result) {
  if (!result || !Array.isArray(result.content)) return [];
  return result.content.filter(isTextBlock).map((block) => block.text.trim());
}

function parseJsonOrText(text) {
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

function payloadFrom(result) {
  if (!result || result.isError) return null;
  if (isObject(result.structuredContent)) return result.structuredContent;
  const texts = textBlocks(result);
  if (texts.length === 0) return null;
  if (texts.length === 1) return parseJsonOrText(texts[0]);
  return { text: texts.join('\n') };
}

function hasRecordId(record) {
  const id = record.record_id;
  if (typeof id === 'number') return Number.isFinite(id);
  return typeof id === 'string' && id.trim().length > 0;
}

function collectRecords(value, out, depth) {
  if (!value || typeof value !== 'object' || depth > 6) return;
  if (Array.isArray(value)) {
    for (const item of value) collectRecords(item, out, depth + 1);
    return;
  }
  if (hasRecordId(value)) {
    out.push(value);
    return;
  }
  for (const child of Object.values(value)) collectRecords(child, out, depth + 1);
}

function recordsFrom(payload) {
  const found = [];
  collectRecords(payload, found, 0);
  const seen = new Set();
  const records = [];
  for (const record of found) {
    const id = String(record.record_id).trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    records.push(record);
  }
  return records;
}

function firstRecordId(payload) {
  const record = recordsFrom(payload)[0];
  return record ? String(record.record_id).trim() : null;
}

function parseAddress(address) {
  const match = REF_RE.exec(String(address ?? ''));
  if (!match) throw invalidRef();
  let identifier;
  try {
    identifier = decodeURIComponent(match[2]).trim();
  } catch {
    throw invalidRef();
  }
  if (!identifier) throw invalidRef();
  return { type: match[1], identifier };
}

async function findRecordId(query, ctx, signal) {
  const result = await ctx.mcp.call(FIND_TOOL, { query }, { signal });
  const payload = payloadFrom(result);
  if (payload === null) throw objectError('查找企业记录失败');
  return firstRecordId(payload);
}

async function fetchRecord(type, recordId, ctx, signal) {
  const result = await ctx.mcp.call(SPECS[type].tool, { record_id: recordId }, { signal });
  return payloadFrom(result);
}

function normalizeData(payload) {
  if (Array.isArray(payload)) return { items: payload };
  if (!isObject(payload)) return { value: payload };
  const keys = Object.keys(payload);
  if (keys.length === 1 && keys[0] === 'text' && typeof payload.text === 'string') {
    return { note: payload.text };
  }
  return payload;
}

function canonicalId(payload, fallback) {
  const id = firstRecordId(payload);
  return id || fallback;
}

function buildLinks(type, id) {
  const encoded = encodeURIComponent(id);
  const links = {};
  for (const peer of SPECS[type].peers) {
    links[peer] = {
      ref: `${ADAPTER_ID}@${peer}=${encoded}`,
      text: LABELS[peer],
    };
  }
  return links;
}

export async function resolve(address, { signal } = {}, ctx) {
  const { type, identifier } = parseAddress(address);
  let recordId = identifier;
  let payload;
  if (LOOKUP_RE.test(identifier)) {
    recordId = await findRecordId(identifier, ctx, signal);
    if (!recordId) throw notFound(type);
    payload = await fetchRecord(type, recordId, ctx, signal);
  } else {
    payload = await fetchRecord(type, recordId, ctx, signal);
    if (payload === null) {
      recordId = await findRecordId(identifier, ctx, signal);
      if (!recordId) throw notFound(type);
      payload = await fetchRecord(type, recordId, ctx, signal);
    }
  }
  if (payload === null) throw notFound(type);
  return {
    type,
    data: normalizeData(payload),
    links: buildLinks(type, canonicalId(payload, recordId)),
  };
}

function previewValue(value) {
  if (!isObject(value)) return oneLine(value, 160);
  try {
    return oneLine(JSON.stringify(value), 160);
  } catch {
    return '';
  }
}

function searchText(record) {
  const parts = ['MarkLens 企业记录'];
  for (const [key, value] of Object.entries(record)) {
    if (parts.length >= 6) break;
    if (key === 'record_id') continue;
    const preview = previewValue(value);
    if (preview) parts.push(`${key}: ${preview}`);
  }
  return parts.join(' · ').slice(0, 1000);
}

function toSearchResult(record) {
  const id = String(record.record_id).trim();
  return {
    ref: `${ADAPTER_ID}@profile=${encodeURIComponent(id)}`,
    text: searchText(record),
  };
}

function upstreamMessage(result) {
  if (!result) return 'MCP 调用无返回';
  const texts = textBlocks(result);
  if (texts.length === 0) return '上游工具返回错误';
  return oneLine(texts.join(' '), 300);
}

function errorMessage(error) {
  return oneLine(error instanceof Error ? error.message : String(error), 300) || '未知错误';
}

function failure(started, kind, message) {
  return { ok: false, latencyMs: Date.now() - started, error: { kind, message } };
}

function resultLimit(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return 5;
  return Math.min(Math.floor(n), 20);
}

export const engine = {
  id: SEARCH_ID,
  group: 'gateway.search',
  name: ADAPTER_ID,
  displayName: 'MarkLens 企业记录',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['marklens.ai', '查找 MarkLens 的企业资料'],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      const q = String(query ?? '').trim();
      if (!q) return failure(started, 'invalid', '查询不能为空');
      try {
        const result = await ctx.mcp.call(FIND_TOOL, { query: q }, { signal: options?.signal });
        if (!result || result.isError) return failure(started, 'api', upstreamMessage(result));
        const payload = payloadFrom(result);
        if (payload === null) return failure(started, 'api', '上游返回为空');
        const records = recordsFrom(payload).slice(0, resultLimit(options?.recallLimit));
        return {
          ok: true,
          latencyMs: Date.now() - started,
          results: records.map(toSearchResult),
        };
      } catch (error) {
        return failure(started, 'api', errorMessage(error));
      }
    },
  },
};
