const ADAPTER_ID = 'guth-14bc6789';
const SRC_RESEARCH_SEARCH = 'guth_14bc6789_research_search';
const SRC_RESEARCH_GET = 'guth_14bc6789_research_get';
const SRC_DATASET_GET = 'guth_14bc6789_dataset_get';
const SRC_NEWS_TODAY = 'guth_14bc6789_news_today';

const LIST_KEYS = ['results', 'items', 'hits', 'matches'];
const ID_KEYS = ['id', 'slug', 'key', 'identifier', 'paperId', 'datasetId', 'uuid'];
const TITLE_KEYS = ['title', 'name', 'headline', 'displayName'];
const TEXT_KEYS = ['summary', 'description', 'abstract', 'snippet', 'tldr', 'subtitle'];

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function textOf(response) {
  const content = response && Array.isArray(response.content) ? response.content : [];
  for (const part of content) {
    if (part && part.type === 'text' && typeof part.text === 'string') return part.text;
  }
  return '';
}

function errorCode(message) {
  if (/not\s*found|no such|unknown|不存在|未找到/i.test(message)) return 'OBJECT_NOT_FOUND';
  if (/auth|unauthor|forbidden|token|login|401|403/i.test(message)) return 'OBJECT_AUTH_REQUIRED';
  return 'UPSTREAM_ERROR';
}

function parsePayload(response) {
  if (response && response.structuredContent != null) {
    const value = response.structuredContent;
    if (typeof value !== 'string') return value;
    try {
      return JSON.parse(value);
    } catch {
      return { text: value };
    }
  }
  const text = textOf(response);
  if (!text) throw fail('上游返回空响应', 'OBJECT_INVALID_RESPONSE');
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

async function callTool(ctx, name, args) {
  const response = await ctx.mcp.call(name, args);
  if (response && response.isError) {
    const message = (textOf(response) || '上游工具返回错误').slice(0, 300);
    throw fail(message, errorCode(message));
  }
  return parsePayload(response);
}

function asObject(data, label) {
  if (!isObject(data)) throw fail(`${label}响应不是对象`, 'OBJECT_INVALID_RESPONSE');
  return data;
}

function decodeId(raw) {
  let id;
  try {
    id = decodeURIComponent(raw);
  } catch {
    throw fail('对象 ID 编码无效', 'OBJECT_INVALID_REF');
  }
  if (!id.trim()) throw fail('对象 ID 为空', 'OBJECT_INVALID_REF');
  return id;
}

export async function resolve(address, _options, ctx) {
  const match = /^(paper|dataset|news)=(.+)$/.exec(String(address ?? ''));
  if (!match) throw fail('未知地址', 'OBJECT_INVALID_REF');
  const [, type, raw] = match;

  if (type === 'news') {
    if (raw !== 'today') throw fail('未知新闻地址', 'OBJECT_INVALID_REF');
    const data = await callTool(ctx, SRC_NEWS_TODAY, {});
    return { type: 'news', data: asObject(data, '新闻') };
  }

  const id = decodeId(raw);
  const tool = type === 'paper' ? SRC_RESEARCH_GET : SRC_DATASET_GET;
  const data = await callTool(ctx, tool, { id });
  return { type, data: asObject(data, type === 'paper' ? '论文' : '数据集') };
}

function appendHinted(out, data) {
  for (const [field, hint] of [['papers', 'paper'], ['datasets', 'dataset']]) {
    if (!Array.isArray(data[field])) continue;
    for (const item of data[field]) out.push({ item, hint });
  }
}

function extractEntries(data) {
  if (Array.isArray(data)) return data.map((item) => ({ item }));
  if (!isObject(data)) return [];
  const key = LIST_KEYS.find((candidate) => Array.isArray(data[candidate]));
  if (key) return data[key].map((item) => ({ item }));
  const out = [];
  appendHinted(out, data);
  return out;
}

function classify(item, hint) {
  const declared = String(item.type ?? item.kind ?? item.object ?? hint ?? '').toLowerCase();
  if (declared.includes('dataset')) return 'dataset';
  if (declared.includes('paper') || declared.includes('article') || declared.includes('research')) return 'paper';
  if (item.rows != null || item.rowCount != null || item.tables != null) return 'dataset';
  return 'paper';
}

function candidateId(item) {
  for (const key of ID_KEYS) {
    const value = item[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  }
  return '';
}

function firstString(item, keys) {
  for (const key of keys) {
    const value = item[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  }
  return '';
}

function oneLine(parts) {
  return parts.filter(Boolean).join(' — ').replace(/\s+/g, ' ').trim().slice(0, 600);
}

function toResult({ item, hint }) {
  if (!isObject(item)) return null;
  const id = candidateId(item);
  if (!id) return null;
  const type = classify(item, hint);
  const title = firstString(item, TITLE_KEYS) || id;
  const context = firstString(item, TEXT_KEYS);
  const text = oneLine([title, context]);
  if (!text) return null;
  return {
    ref: `${ADAPTER_ID}@${type}=${encodeURIComponent(id)}`,
    text
  };
}

function recallLimit(options) {
  const raw = Number(options && options.recallLimit);
  if (!Number.isFinite(raw) || raw <= 0) return 8;
  return Math.min(50, Math.max(1, Math.floor(raw)));
}

function collectResults(data, limit) {
  const results = [];
  for (const entry of extractEntries(data)) {
    if (results.length >= limit) break;
    const result = toResult(entry);
    if (result) results.push(result);
  }
  return results;
}

async function search(query, options, ctx) {
  const started = Date.now();
  const text = String(query ?? '').trim();
  if (!text) return { ok: true, latencyMs: 0, results: [] };

  try {
    if (options && options.signal && options.signal.aborted) {
      throw fail('检索已取消', 'UPSTREAM_ERROR');
    }
    const data = await callTool(ctx, SRC_RESEARCH_SEARCH, { query: text });
    return {
      ok: true,
      latencyMs: Date.now() - started,
      results: collectResults(data, recallLimit(options))
    };
  } catch (error) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      error: {
        kind: 'api',
        message: error && error.message ? error.message : '检索失败'
      }
    };
  }
}

export const engine = {
  id: 'gateway.search:guth-14bc6789',
  group: 'gateway.search',
  name: 'guth',
  displayName: 'Guth 研究资料',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['retrieval augmented generation evaluation', 'AI benchmark datasets']
    }
  ],
  runtime: { kind: 'search', search }
};
