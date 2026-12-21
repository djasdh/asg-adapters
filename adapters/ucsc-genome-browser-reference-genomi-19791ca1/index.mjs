const ADAPTER_ID = 'ucsc-genome-browser-reference-genomi-19791ca1';
const SOURCE = 'ucsc_list_genomes';

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function firstText(r) {
  if (!r || !Array.isArray(r.content)) return null;
  const hit = r.content.find((x) => x && x.type === 'text' && typeof x.text === 'string');
  return hit ? hit.text : null;
}

function decode(r) {
  if (!r) throw fail('上游无响应');
  if (r.isError) throw fail(firstText(r) || '上游读取失败');
  if (isObject(r.structuredContent)) return r.structuredContent;
  const text = firstText(r);
  if (typeof text !== 'string') throw fail('上游未返回可解析内容');
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function unwrap(value) {
  if (!isObject(value)) return value;
  let inner = value.data;
  if (inner == null) inner = value.result;
  if (inner == null || inner === value) return value;
  return unwrap(inner);
}

function extractRaw(payload) {
  const body = unwrap(payload);
  if (Array.isArray(body)) return body;
  if (!isObject(body)) throw fail('上游基因组列表格式异常');
  const keys = ['ucscGenomes', 'genomes', 'items', 'results'];
  const key = keys.find((k) => body[k] != null);
  return key ? body[key] : body;
}

function asText(value) {
  if (typeof value !== 'string') return '';
  return value.trim();
}

function isNonEmpty(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function isGenomeId(id) {
  return /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(id);
}

function pickId(value) {
  const keys = ['db', 'genome', 'id', 'name', 'ucscGenome', 'assembly'];
  const key = keys.find((k) => isNonEmpty(value[k]));
  return key ? asText(value[key]) : '';
}

function recordFrom(value, fallbackId) {
  if (typeof value === 'string') {
    const id = asText(fallbackId) || asText(value);
    if (!isGenomeId(id)) return null;
    return { id, fields: { description: asText(value) } };
  }
  if (!isObject(value)) return null;
  const id = asText(fallbackId) || pickId(value);
  if (!isGenomeId(id)) return null;
  return { id, fields: value };
}

function normalizeEntries(raw) {
  let pairs = null;
  if (Array.isArray(raw)) {
    pairs = raw.map((v) => recordFrom(v, ''));
  } else if (isObject(raw)) {
    pairs = Object.entries(raw).map(([k, v]) => recordFrom(v, k));
  }
  if (!pairs) throw fail('上游基因组列表格式异常');
  const records = pairs.filter(Boolean);
  if (records.length === 0) throw fail('上游未返回任何参考基因组');
  return records;
}

async function listGenomes(ctx) {
  const response = await ctx.mcp.call(SOURCE, {});
  const payload = decode(response);
  const raw = extractRaw(payload);
  return normalizeEntries(raw);
}

function matchesAll(text, tokens) {
  return tokens.every((token) => text.includes(token));
}

function idRank(id, tokens) {
  if (tokens.every((token) => id === token)) return 0;
  if (tokens.every((token) => id.startsWith(token))) return 1;
  if (tokens.every((token) => id.includes(token))) return 2;
  return 3;
}

function score(record, tokens) {
  const fields = record.fields;
  const text = [record.id, fields.description, fields.scientificName, fields.organism, fields.name]
    .filter((value) => typeof value === 'string')
    .join(' ')
    .toLowerCase();
  if (!matchesAll(text, tokens)) return -1;
  return idRank(record.id.toLowerCase(), tokens);
}

function rank(records, tokens) {
  const scored = [];
  for (const record of records) {
    const value = score(record, tokens);
    if (value >= 0) scored.push({ record, value });
  }
  scored.sort((a, b) => a.value - b.value || a.record.id.localeCompare(b.record.id));
  return scored.map((item) => item.record);
}

function describe(record) {
  const parts = [record.fields.description, record.fields.organism].filter(isNonEmpty);
  const suffix = parts.length ? ` — ${parts[0]}` : '';
  return `${record.id}${suffix}`.replace(/\s+/g, ' ').trim();
}

function toResult(record) {
  return {
    ref: `${ADAPTER_ID}@genome=${record.id}`,
    text: describe(record)
  };
}

function clampLimit(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 1) return 10;
  return Math.min(Math.floor(n), 50);
}

function errorText(err) {
  if (err && typeof err.message === 'string' && err.message.trim()) return err.message;
  return '搜索失败';
}

async function search(query, options, ctx) {
  const started = Date.now();
  try {
    const q = String(query ?? '').trim().toLowerCase();
    if (!q) throw fail('搜索词不能为空');
    const records = await listGenomes(ctx);
    const limit = clampLimit(options ? options.recallLimit : undefined);
    const ranked = rank(records, q.split(/\s+/).filter(Boolean));
    const results = ranked.slice(0, limit).map(toResult);
    return { ok: true, latencyMs: Date.now() - started, results };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      error: { kind: 'api', message: errorText(err) }
    };
  }
}

export async function resolve(address, _meta, ctx) {
  const match = /^genome=([A-Za-z0-9][A-Za-z0-9._-]*)$/.exec(address);
  if (!match) throw fail('未知地址', 'OBJECT_INVALID_REF');
  const wanted = match[1];
  const records = await listGenomes(ctx);
  const record = records.find((item) => item.id === wanted);
  if (!record) throw fail(`未找到参考基因组：${wanted}`, 'OBJECT_NOT_FOUND');
  return {
    type: 'genome',
    data: { ...record.fields, genome: record.id }
  };
}

export const engine = {
  id: `gateway.search:${ADAPTER_ID}`,
  group: 'gateway.search',
  name: ADAPTER_ID,
  displayName: 'UCSC 参考基因组',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['human', 'hg38', 'mouse']
    }
  ],
  runtime: {
    kind: 'search',
    search
  }
};
