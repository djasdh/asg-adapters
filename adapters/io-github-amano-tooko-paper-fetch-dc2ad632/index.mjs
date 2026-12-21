const ADAPTER_ID = 'io-github-amano-tooko-paper-fetch-dc2ad632';
const SEARCH_TOOL = 'paper_fetch_mcp_search';
const FETCH_TOOL = 'paper_fetch_mcp_fetch';
const DEFAULT_LIMIT = 5;
const MAX_LIMIT = 20;

function fail(message, code) {
  const error = new Error(message);
  error.code = code;
  throw error;
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function oneLine(value) {
  return String(value).replace(/\s+/g, ' ').trim();
}

function normalizeDoi(value) {
  if (typeof value !== 'string') return null;
  const doi = value.trim()
    .replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '')
    .replace(/^doi:\s*/i, '');
  return /^10\.\d{4,9}\/\S+$/.test(doi) ? doi : null;
}

function readDoi(item) {
  if (!isPlainObject(item)) return null;
  return normalizeDoi(item.doi ?? item.DOI ?? item.Doi);
}

function collectText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  return content
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n');
}

function parseJsonText(text) {
  try {
    return JSON.parse(text);
  } catch {
    // 尝试从带前缀或后缀说明的文本中提取 JSON。
  }
  const starts = [text.indexOf('{'), text.indexOf('[')].filter((index) => index >= 0);
  if (!starts.length) fail('上游返回内容不是 JSON', 'OBJECT_INVALID_RESPONSE');
  const start = Math.min(...starts);
  const end = Math.max(text.lastIndexOf('}'), text.lastIndexOf(']'));
  if (end <= start) fail('上游返回的 JSON 不完整', 'OBJECT_INVALID_RESPONSE');
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    fail('上游返回的 JSON 无法解析', 'OBJECT_INVALID_RESPONSE');
  }
}

function toolFailure(result) {
  const text = (collectText(result) || JSON.stringify(result?.structuredContent ?? '')).slice(0, 500);
  if (/UNPAYWALL_EMAIL|email address|邮箱/i.test(text)) {
    fail('上游需要配置 UNPAYWALL_EMAIL', 'OBJECT_AUTH_REQUIRED');
  }
  if (/not found|no (?:open access|pdf|result)|unavailable|未找到|无法/i.test(text)) {
    fail(`上游未找到可用论文：${oneLine(text)}`, 'OBJECT_NOT_FOUND');
  }
  fail(`上游工具调用失败：${oneLine(text) || '未知错误'}`, 'OBJECT_UNAVAILABLE');
}

function getPayload(result) {
  if (result?.isError) toolFailure(result);
  const structured = result?.structuredContent;
  if (structured !== undefined && structured !== null && typeof structured === 'object') {
    return structured;
  }
  const text = collectText(result);
  if (!text.trim()) fail('上游没有返回数据', 'OBJECT_INVALID_RESPONSE');
  return parseJsonText(text);
}

function isPaperRecord(item) {
  return isPlainObject(item) && (readDoi(item) !== null || typeof item.title === 'string');
}

function findPaperArray(root) {
  const queue = [root];
  let visited = 0;
  while (queue.length && visited < 256) {
    const node = queue.shift();
    visited += 1;
    if (Array.isArray(node)) {
      if (node.some(isPaperRecord)) return node;
      continue;
    }
    if (isPlainObject(node)) {
      for (const value of Object.values(node)) queue.push(value);
    }
  }
  return null;
}

function scalarText(value) {
  if (typeof value === 'string' || typeof value === 'number') return oneLine(value);
  return '';
}

function paperLine(item, doi) {
  const title = scalarText(item.title);
  if (title) {
    const year = scalarText(item.year ?? item.publication_year ?? item.published);
    const journal = scalarText(item.journal ?? item.venue ?? item.container_title);
    return oneLine([title, year, journal, `DOI: ${doi}`].filter(Boolean).join(' | ')).slice(0, 800);
  }
  return oneLine(`DOI: ${doi} | ${JSON.stringify(item)}`).slice(0, 800);
}

function toLimit(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return DEFAULT_LIMIT;
  return Math.max(1, Math.min(MAX_LIMIT, Math.floor(number)));
}

function readQuery(query) {
  if (typeof query !== 'string' || !query.trim()) fail('搜索关键词不能为空', 'OBJECT_INVALID_REF');
  return query.trim();
}

function buildResults(items, limit) {
  const results = [];
  for (const item of items) {
    const doi = readDoi(item);
    if (!doi) continue;
    results.push({
      ref: `${ADAPTER_ID}@paper=${doi}`,
      text: paperLine(item, doi)
    });
    if (results.length >= limit) break;
  }
  return results;
}

function failureMessage(message) {
  if (/UNPAYWALL_EMAIL|email address|邮箱/i.test(message)) {
    fail(message, 'OBJECT_AUTH_REQUIRED');
  }
  fail(message, 'OBJECT_UNAVAILABLE');
}

function assertAvailable(data) {
  if (data.success === false || data.ok === false) {
    failureMessage(scalarText(data.message ?? data.error ?? data.reason) || '上游表示本次查询未成功');
  }
  if (data.found === false) fail('上游未找到该 DOI 对应的论文', 'OBJECT_NOT_FOUND');
  if (data.available === false) fail('当前环境下该论文不可获取', 'OBJECT_UNAVAILABLE');
  if (typeof data.error === 'string' && data.error.trim()) failureMessage(oneLine(data.error).slice(0, 300));
}

export async function resolve(address, { signal, version }, ctx) {
  const match = /^paper=(.+)$/.exec(address);
  if (!match) fail('未知地址，应为 paper=<DOI>', 'OBJECT_INVALID_REF');
  const doi = normalizeDoi(match[1]);
  if (!doi) fail('无效 DOI，应形如 10.xxxx/xxxxx', 'OBJECT_INVALID_REF');
  const result = await ctx.mcp.call(FETCH_TOOL, { doi, check_only: true });
  if (result?.isError) toolFailure(result);
  const data = getPayload(result);
  if (!isPlainObject(data)) fail('上游返回的论文数据不是对象', 'OBJECT_INVALID_RESPONSE');
  assertAvailable(data);
  return { type: 'paper', data };
}

export const engine = {
  id: 'gateway.search:io-github-amano-tooko-paper-fetch-dc2ad632',
  group: 'gateway.search',
  name: 'paper-fetch',
  displayName: 'paper-fetch 论文搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: [
        'transformer protein structure prediction',
        'large language model code generation'
      ]
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const text = readQuery(query);
        const limit = toLimit(options?.recallLimit);
        const result = await ctx.mcp.call(SEARCH_TOOL, { query: text, limit });
        if (result?.isError) toolFailure(result);
        const items = findPaperArray(getPayload(result));
        if (!items) fail('上游搜索结果缺少论文列表', 'OBJECT_INVALID_RESPONSE');
        return {
          ok: true,
          latencyMs: Date.now() - started,
          results: buildResults(items, limit)
        };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: oneLine(error?.message || '论文搜索失败') }
        };
      }
    }
  }
};
