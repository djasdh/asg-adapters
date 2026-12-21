const ADAPTER = 'lebanese-legislation-dc3e06ea';

function fail(code, message) {
  const error = new Error(message || code);
  error.code = code;
  return error;
}

function textOf(result) {
  const content = Array.isArray(result && result.content) ? result.content : [];
  const block = content.find((item) => item && item.type === 'text' && typeof item.text === 'string');
  return block ? block.text : '';
}

function classify(message) {
  if (/auth|unauthor|401|403|login|credential/i.test(message)) {
    return fail('OBJECT_AUTH_REQUIRED', message);
  }
  if (/not found|404|no such|unknown|does not exist/i.test(message)) {
    return fail('OBJECT_NOT_FOUND', message);
  }
  return fail('OBJECT_UPSTREAM', message);
}

function parsePayload(result) {
  const structured = result.structuredContent;
  if (structured !== undefined && structured !== null) {
    if (typeof structured !== 'string') return structured;
    try {
      return JSON.parse(structured);
    } catch {
      return { text: structured };
    }
  }
  const text = textOf(result);
  if (!text) throw fail('OBJECT_UPSTREAM', '上游返回空内容');
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

async function call(tool, args, ctx) {
  let result;
  try {
    result = await ctx.mcp.call(tool, args);
  } catch (error) {
    throw fail('OBJECT_UPSTREAM', error && error.message ? error.message : '上游调用失败');
  }
  if (!result) throw fail('OBJECT_UPSTREAM', '上游无响应');
  if (result.isError) throw classify(textOf(result) || '上游返回错误');
  return parsePayload(result);
}

function parseId(value) {
  const text = String(value || '').trim();
  if (!/^\d+$/.test(text) || Number(text) < 1) {
    throw fail('OBJECT_INVALID_REF', '无效的数字 ID');
  }
  return Number(text);
}

function decodePart(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    throw fail('OBJECT_INVALID_REF', '无效的条文编号编码');
  }
}

function splitArticle(value) {
  const text = String(value || '');
  const slash = text.indexOf('/');
  if (slash <= 0 || slash === text.length - 1) {
    throw fail('OBJECT_INVALID_REF', '条文地址应为 article=<lawId>/<number>');
  }
  const lawId = parseId(text.slice(0, slash));
  const number = decodePart(text.slice(slash + 1)).trim();
  if (!number) throw fail('OBJECT_INVALID_REF', '缺少条文编号');
  return { lawId, number };
}

async function resolveLaw(value, ctx) {
  const id = parseId(value);
  const data = await call('get_law', { id }, ctx);
  return { type: 'law', data };
}

async function resolveArticle(value, ctx) {
  const { lawId, number } = splitArticle(value);
  const data = await call('get_article', { law_id: lawId, article_number: number }, ctx);
  return {
    type: 'article',
    data,
    links: {
      law: {
        ref: `${ADAPTER}@law=${lawId}`,
        text: '所属法律'
      }
    }
  };
}

async function resolveIssue(value, ctx) {
  const id = parseId(value);
  const data = await call('get_gazette_issue', { id }, ctx);
  return { type: 'issue', data };
}

export async function resolve(address, { signal, version }, ctx) {
  void signal;
  void version;
  const match = /^(law|article|issue)=(.+)$/.exec(String(address || ''));
  if (!match) throw fail('OBJECT_INVALID_REF', '未知地址');
  if (match[1] === 'law') return resolveLaw(match[2], ctx);
  if (match[1] === 'article') return resolveArticle(match[2], ctx);
  return resolveIssue(match[2], ctx);
}

const KIND_ALIASES = {
  law: 'law',
  laws: 'law',
  article: 'article',
  articles: 'article',
  issue: 'issue',
  issues: 'issue',
  gazette: 'issue',
  gazettes: 'issue',
  gazette_issue: 'issue',
  gazette_issues: 'issue'
};

function normalizeKind(value) {
  const key = String(value || '').toLowerCase();
  return KIND_ALIASES[key] || null;
}

function pick(item, keys) {
  for (const key of keys) {
    const value = item[key];
    if (value !== undefined && value !== null && value !== '') return value;
  }
  return '';
}

function oneLine(value) {
  return String(value || '').replace(/\s+/g, ' ').trim();
}

function idOf(item, keys) {
  for (const key of keys) {
    let value = item[key];
    if (value && typeof value === 'object') value = value.id;
    const text = String(value === undefined || value === null ? '' : value).trim();
    if (/^\d+$/.test(text) && Number(text) > 0) return text;
  }
  return '';
}

function resultText(item) {
  const parts = [
    pick(item, ['title', 'title_ar', 'name', 'citation']),
    pick(item, ['snippet', 'summary', 'text', 'excerpt', 'description']),
    pick(item, ['law_title', 'date', 'issued_on'])
  ].filter(Boolean);
  return oneLine(parts.join(' — ')) || '未命名结果';
}

function candidate(item, hint) {
  if (!item || typeof item !== 'object') return null;
  const kind = normalizeKind(pick(item, ['type', 'kind', 'object_type', 'result_type']) || hint);
  const text = resultText(item);
  if (kind === 'law') {
    const id = idOf(item, ['id', 'law_id']);
    return id ? { ref: `${ADAPTER}@law=${id}`, text } : null;
  }
  if (kind === 'issue') {
    const id = idOf(item, ['id', 'issue_id', 'gazette_id', 'gazette_issue_id']);
    return id ? { ref: `${ADAPTER}@issue=${id}`, text } : null;
  }
  if (kind === 'article') {
    const lawId = idOf(item, ['law_id', 'lawId', 'parent_law_id', 'law']);
    const number = pick(item, ['article_number', 'articleNumber', 'number', 'article_no', 'article']);
    if (!lawId || number === '') return null;
    return { ref: `${ADAPTER}@article=${lawId}/${encodeURIComponent(String(number).trim())}`, text };
  }
  return null;
}

function addGroups(out, data, keys, kind) {
  for (const key of keys) {
    if (Array.isArray(data[key])) out.push({ kind, items: data[key] });
  }
}

function groups(data) {
  if (Array.isArray(data)) return [{ kind: null, items: data }];
  if (!data || typeof data !== 'object') return [];
  for (const key of ['results', 'data']) {
    const value = data[key];
    if (value && typeof value === 'object' && !Array.isArray(value)) return groups(value);
  }
  for (const key of ['results', 'items', 'hits', 'data']) {
    if (Array.isArray(data[key])) return [{ kind: null, items: data[key] }];
  }
  const out = [];
  addGroups(out, data, ['laws', 'law'], 'law');
  addGroups(out, data, ['articles', 'article'], 'article');
  addGroups(out, data, ['issues', 'issue', 'gazette', 'gazettes', 'gazette_issues'], 'issue');
  return out;
}

function toCandidates(data, limit) {
  const out = [];
  const seen = new Set();
  for (const group of groups(data)) {
    for (const item of group.items) {
      const found = candidate(item, group.kind);
      if (!found || seen.has(found.ref)) continue;
      seen.add(found.ref);
      out.push(found);
      if (out.length >= limit) return out;
    }
  }
  return out;
}

function searchLimit(options) {
  const wanted = Number(options && options.recallLimit);
  if (!Number.isFinite(wanted) || wanted < 1) return 10;
  return Math.min(Math.floor(wanted), 50);
}

export const engine = {
  id: 'gateway.search:lebanese-legislation',
  group: 'gateway.search',
  name: 'lebanese-legislation',
  displayName: '黎巴嫩立法搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['Law 321/2023 article 73', 'code of obligations article 1', 'Official Gazette 2023']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        if (!query || !String(query).trim()) {
          return { ok: true, latencyMs: Date.now() - started, results: [] };
        }
        if (options && options.signal && options.signal.aborted) {
          throw fail('OBJECT_UPSTREAM', '搜索已取消');
        }
        const limit = searchLimit(options);
        const data = await call('search', { query: String(query).trim(), limit }, ctx);
        const results = toCandidates(data, limit);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: {
            kind: 'api',
            message: error && error.message ? error.message : '搜索失败'
          }
        };
      }
    }
  }
};
