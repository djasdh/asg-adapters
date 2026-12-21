const ADAPTER = 'saltcrate-oracle-web-search-extracti-badd02a6';
const SOURCE = 'saltcrate_oracle_search';
const CVE_SINGLE = /^CVE-\d{4}-\d{4,7}$/i;
const CVE_GLOBAL = /CVE-\d{4}-\d{4,7}/gi;
const URL_KEYS = ['url', 'link', 'href'];
const TITLE_KEYS = ['title', 'name'];
const SNIPPET_KEYS = ['snippet', 'description', 'summary', 'content', 'text'];

function errorWithCode(message, code) {
  const err = new Error(message);
  err.code = code;
  return err;
}

function isRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function oneLine(value, max) {
  if (typeof value !== 'string') return '';
  let text = value.replace(/\s+/g, ' ').trim();
  if (max && text.length > max) text = text.slice(0, max - 1) + '…';
  return text;
}

function pick(value, keys) {
  for (const key of keys) {
    if (typeof value[key] === 'string' && value[key].trim()) return value[key];
  }
  return '';
}

function toResult(raw) {
  if (!isRecord(raw)) return null;
  const url = pick(raw, URL_KEYS).trim();
  const title = oneLine(pick(raw, TITLE_KEYS), 300);
  const snippet = oneLine(pick(raw, SNIPPET_KEYS), 2000);
  if (!/^https?:\/\//i.test(url)) return null;
  if (!title && !snippet) return null;
  return { title, url, snippet };
}

function dedupe(items) {
  const seen = new Set();
  const output = [];
  for (const item of items) {
    if (seen.has(item.url)) continue;
    seen.add(item.url);
    output.push(item);
  }
  return output;
}

function findResults(node) {
  const stack = [node];
  while (stack.length) {
    const current = stack.shift();
    if (Array.isArray(current)) {
      const found = current.map(toResult).filter(Boolean);
      if (found.length) return dedupe(found);
      for (const value of current) stack.push(value);
    } else if (isRecord(current)) {
      for (const value of Object.values(current)) stack.push(value);
    }
  }
  return [];
}

function jsonFromText(text) {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function isErrorResult(result) {
  return !result || result.isError === true;
}

function parseTextPart(part) {
  if (!isRecord(part)) return undefined;
  if (part.type !== 'text') return undefined;
  if (typeof part.text !== 'string') return undefined;
  return jsonFromText(part.text.trim());
}

function payloadOf(result) {
  if (isErrorResult(result)) {
    throw errorWithCode('上游 search 调用失败', 'OBJECT_UPSTREAM_ERROR');
  }
  if (result.structuredContent != null) return result.structuredContent;
  const parts = Array.isArray(result.content) ? result.content : [];
  for (const part of parts) {
    const parsed = parseTextPart(part);
    if (parsed !== undefined) return parsed;
  }
  throw errorWithCode('上游 search 返回无法解析为 JSON', 'OBJECT_INVALID_RESPONSE');
}

async function searchUpstream(query, ctx) {
  try {
    const result = await ctx.mcp.call(SOURCE, { query });
    return findResults(payloadOf(result));
  } catch (err) {
    if (err && err.code) throw err;
    const message = err && err.message ? err.message : '未知错误';
    throw errorWithCode(`上游 search 调用失败: ${message}`, 'OBJECT_UPSTREAM_ERROR');
  }
}

function extractCves(text) {
  const found = new Set();
  const re = new RegExp(CVE_GLOBAL.source, CVE_GLOBAL.flags);
  let match = re.exec(text);
  while (match) {
    found.add(match[0].toUpperCase());
    match = re.exec(text);
  }
  return [...found];
}

function queryCve(query) {
  if (CVE_SINGLE.test(query)) return query.toUpperCase();
  return '';
}

function candidateText(id, result) {
  const parts = [id, result.title, result.snippet].filter(Boolean);
  return oneLine(parts.join(' — '), 600);
}

function candidatesFrom(query, results) {
  const fixed = queryCve(query);
  const byId = new Map();
  for (const result of results) {
    const haystack = [result.title, result.snippet, result.url].join(' ');
    const ids = extractCves(haystack);
    if (fixed && ids.indexOf(fixed) === -1) ids.push(fixed);
    for (const id of ids) {
      if (byId.has(id)) continue;
      byId.set(id, {
        ref: `${ADAPTER}@vulnerability=${id}`,
        text: candidateText(id, result)
      });
    }
  }
  return [...byId.values()];
}

function errorMessage(err) {
  if (err && err.message) return String(err.message);
  return '搜索失败';
}

function mentionsCve(result, id) {
  const text = [result.title, result.url, result.snippet].join(' ').toUpperCase();
  return text.includes(id);
}

export async function resolve(address, context, ctx) {
  const match = /^vulnerability=(CVE-\d{4}-\d{4,7})$/i.exec(String(address));
  if (!match) {
    throw errorWithCode('未知地址，应为 vulnerability=CVE-YYYY-NNNN', 'OBJECT_INVALID_REF');
  }
  const id = match[1].toUpperCase();
  const results = await searchUpstream(id, ctx);
  const matched = dedupeResultsFor(id, results);
  if (matched.length === 0) {
    throw errorWithCode(`未找到 ${id} 的公开检索结果`, 'OBJECT_NOT_FOUND');
  }
  return {
    type: 'vulnerability',
    data: { id, query: id, results: matched }
  };
}

function dedupeResultsFor(id, results) {
  return results.filter((result) => mentionsCve(result, id));
}

export const engine = {
  id: `gateway.search:${ADAPTER}`,
  group: 'gateway.search',
  name: 'saltcrate-oracle-cve',
  displayName: 'SaltCrate Oracle CVE 检索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: [
        'CVE-2024-3094',
        'log4j CVE',
        'OpenSSH CVE'
      ]
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const q = typeof query === 'string' ? query.trim() : '';
        if (!q) throw errorWithCode('query 不能为空', 'OBJECT_INVALID_REF');
        const results = await searchUpstream(q, ctx);
        return {
          ok: true,
          latencyMs: Date.now() - started,
          results: candidatesFrom(q, results)
        };
      } catch (err) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: errorMessage(err) }
        };
      }
    }
  }
};
