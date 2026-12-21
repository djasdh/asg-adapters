const ADAPTER_ID = 'seller-agent-chinese-book-review-cat-637498bb';
const SEARCH_SOURCE = 'seller_agent_catalog_search';
const PURCHASE_SOURCE = 'seller_agent_purchase_instructions';
const REVIEW_ID = /^review-[A-Za-z0-9._-]+$/;
const REVIEW_ADDRESS = /^review=([A-Za-z0-9][A-Za-z0-9._-]*)$/;
const ARTICLE_ADDRESS = /^article=([A-Za-z0-9][A-Za-z0-9._-]*)$/;

function fail(code, message) {
  throw Object.assign(new Error(message), { code });
}

function parseJsonText(text) {
  const cleaned = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  try {
    return JSON.parse(cleaned);
  } catch {
    // 继续尝试提取文本中的 JSON 片段。
  }
  const objectStart = cleaned.indexOf('{');
  const arrayStart = cleaned.indexOf('[');
  let start = -1;
  if (objectStart >= 0) start = objectStart;
  if (arrayStart >= 0 && (start < 0 || arrayStart < start)) start = arrayStart;
  const end = Math.max(cleaned.lastIndexOf('}'), cleaned.lastIndexOf(']'));
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(cleaned.slice(start, end + 1));
  } catch {
    return null;
  }
}

function resultPayloads(result) {
  const payloads = [];
  if (result && result.structuredContent != null) payloads.push(result.structuredContent);
  for (const part of result?.content ?? []) {
    if (part?.type === 'text' && typeof part.text === 'string') {
      payloads.push(parseJsonText(part.text) ?? part.text);
    }
  }
  return payloads;
}

function recordId(value) {
  const raw = value.content_id ?? value.review_id ?? value.id;
  return typeof raw === 'string' && REVIEW_ID.test(raw) ? raw : null;
}

function addRecord(value, records) {
  const id = recordId(value);
  if (id && !records.has(id)) records.set(id, { ...value, id });
}

function collectRecords(value, records) {
  if (!value || typeof value !== 'object') return;
  if (!Array.isArray(value)) addRecord(value, records);
  for (const child of Object.values(value)) collectRecords(child, records);
}

function recordsFromLines(text, records) {
  for (const line of text.split(/\r?\n/)) {
    const match = /review-\d+/.exec(line);
    if (match && !records.has(match[0])) {
      records.set(match[0], { id: match[0], listing: line.trim() });
    }
  }
}

function extractRecords(result) {
  const records = new Map();
  for (const payload of resultPayloads(result)) {
    if (typeof payload === 'string') recordsFromLines(payload, records);
    else collectRecords(payload, records);
  }
  return [...records.values()];
}

function resultErrorText(result) {
  return (result?.content ?? [])
    .filter((part) => typeof part?.text === 'string')
    .map((part) => part.text)
    .join(' ');
}

async function fetchReview(id, ctx) {
  const result = await ctx.mcp.call(SEARCH_SOURCE, { query: '' });
  if (result?.isError) fail('UPSTREAM_ERROR', '上游书目查询失败');
  const records = extractRecords(result);
  if (records.length === 0) fail('UPSTREAM_ERROR', '上游未返回可解析的书目记录');
  const record = records.find((item) => item.id === id);
  if (!record) fail('OBJECT_NOT_FOUND', `未找到评论 ${id}`);
  return record;
}

function firstPayload(result) {
  const payload = resultPayloads(result).find((item) => item != null && item !== '');
  return payload ?? fail('UPSTREAM_ERROR', '上游返回空内容');
}

async function fetchArticle(id, ctx) {
  const result = await ctx.mcp.call(PURCHASE_SOURCE, { content_id: id });
  if (!result?.isError) {
    return { content_id: id, instructions: firstPayload(result) };
  }
  const message = resultErrorText(result);
  if (/not found|unknown|invalid|不存在|未找到/i.test(message)) {
    fail('OBJECT_NOT_FOUND', `未找到付费文章 ${id} 的购买说明`);
  }
  fail('UPSTREAM_ERROR', message || '上游购买说明读取失败');
}

export async function resolve(address, { signal } = {}, ctx) {
  if (signal?.aborted) fail('OBJECT_INVALID_REF', '请求已取消');

  const reviewMatch = REVIEW_ADDRESS.exec(address);
  if (reviewMatch) {
    const id = reviewMatch[1];
    const data = await fetchReview(id, ctx);
    return {
      type: 'review',
      data,
      links: {
        article: {
          ref: `${ADAPTER_ID}@article=${id}`,
          text: '付费全文购买说明（不含正文）'
        }
      }
    };
  }

  const articleMatch = ARTICLE_ADDRESS.exec(address);
  if (articleMatch) {
    const data = await fetchArticle(articleMatch[1], ctx);
    return { type: 'article', data };
  }

  fail('OBJECT_INVALID_REF', '未知地址');
}

function normalizedQuery(query) {
  return typeof query === 'string' ? query.trim() : '';
}

function resultLimit(value) {
  const limit = Number(value);
  if (!Number.isFinite(limit) || limit <= 0) return 10;
  return Math.min(Math.floor(limit), 50);
}

function failed(started, kind, message) {
  return { ok: false, latencyMs: Date.now() - started, error: { kind, message } };
}

function toSearchResult(record) {
  return {
    ref: `${ADAPTER_ID}@review=${record.id}`,
    text: JSON.stringify(record)
  };
}

export const engine = {
  id: 'gateway.search:seller-agent-chinese-book-review-cat-637498bb',
  group: 'gateway.search',
  name: 'seller-agent-catalog',
  displayName: '中文书评目录搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['关于语言与心智的中文书评', 'Narrative Economics', 'review-003']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      const text = normalizedQuery(query);
      if (!text) return failed(started, 'input', '查询不能为空');
      if (options?.signal?.aborted) return failed(started, 'cancelled', '查询已取消');

      try {
        const result = await ctx.mcp.call(SEARCH_SOURCE, { query: text });
        if (result?.isError) {
          return failed(started, 'api', resultErrorText(result) || '上游检索失败');
        }
        const records = extractRecords(result);
        const results = records.slice(0, resultLimit(options?.recallLimit)).map(toSearchResult);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return failed(started, 'api', error?.message || '上游检索失败');
      }
    }
  }
};
