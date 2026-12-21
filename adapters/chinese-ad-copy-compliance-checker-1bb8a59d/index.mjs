const ADAPTER_ID = 'chinese-ad-copy-compliance-checker-1bb8a59d';
const RULES_TOOL = 'cn_ad_compliance_platform_rules';
const WORDS_TOOL = 'cn_ad_compliance_banned_words';
const EXPLAIN_TOOL = 'cn_ad_compliance_explain_violation';

const PLATFORMS = new Set(['xiaohongshu', 'douyin', 'wechat', 'toutiao', 'baijiahao']);
const WORD_KEYS = ['word', 'term', 'phrase', 'banned_word', 'bannedWord', 'keyword'];
const SEARCH_ENGINE_ID = `gateway.search:${ADAPTER_ID}`;

function coded(code, message) {
  return Object.assign(new Error(message), { code });
}

function clip(value, max) {
  const text = String(value ?? '');
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function oneLine(value) {
  let text;
  if (typeof value === 'string') {
    text = value;
  } else {
    try {
      text = JSON.stringify(value);
    } catch {
      text = String(value);
    }
  }
  return clip(String(text ?? '').replace(/\s+/g, ' ').trim(), 600);
}

function firstText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  const part = content.find(
    (item) => item?.type === 'text' && typeof item.text === 'string' && item.text.trim()
  );
  return part ? part.text.trim() : '';
}

function errorText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  const text = content
    .map((item) => (typeof item?.text === 'string' ? item.text : ''))
    .join(' ')
    .trim();
  return clip(text || '上游工具返回错误', 300);
}

function errorCode(message) {
  if (/401|403|unauthor|forbidden|api key|令牌|鉴权/i.test(message)) {
    return 'OBJECT_AUTH_REQUIRED';
  }
  if (/not found|no match|未找到|不存在/i.test(message)) {
    return 'OBJECT_NOT_FOUND';
  }
  return 'OBJECT_UPSTREAM_ERROR';
}

function extractPayload(result) {
  if (result?.structuredContent != null) {
    return result.structuredContent;
  }
  const text = firstText(result);
  if (!text) {
    return undefined;
  }
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

async function callPayload(ctx, name, args) {
  const result = await ctx.mcp.call(name, args);
  if (result?.isError) {
    const message = errorText(result);
    throw coded(errorCode(message), message);
  }
  const payload = extractPayload(result);
  if (payload == null) {
    throw coded('OBJECT_UPSTREAM_ERROR', '上游未返回可用数据');
  }
  return payload;
}

function parseAddress(address) {
  const match = /^(platform|word|rule):(.+)$/.exec(String(address ?? ''));
  if (!match) {
    throw coded('OBJECT_INVALID_REF', '未知地址');
  }
  let value;
  try {
    value = decodeURIComponent(match[2]).trim();
  } catch {
    throw coded('OBJECT_INVALID_REF', '地址编码无效');
  }
  if (!value || value.length > 200) {
    throw coded('OBJECT_INVALID_REF', '地址参数无效');
  }
  const kind = match[1];
  if (kind === 'platform' && !PLATFORMS.has(value)) {
    throw coded('OBJECT_INVALID_REF', '不支持的平台');
  }
  return { kind, value };
}

export async function resolve(address, options, ctx) {
  if (options?.signal?.aborted) {
    throw coded('OBJECT_CANCELLED', '请求已取消');
  }
  const { kind, value } = parseAddress(address);
  if (kind === 'platform') {
    const data = await callPayload(ctx, RULES_TOOL, { platform: value });
    return { type: 'law', data };
  }
  if (kind === 'word') {
    const data = await callPayload(ctx, EXPLAIN_TOOL, { word: value });
    return { type: 'law', data };
  }
  const data = await callPayload(ctx, WORDS_TOOL, { rule: value });
  return { type: 'law', data };
}

function readWord(entry) {
  for (const key of WORD_KEYS) {
    const value = entry[key];
    if (typeof value === 'string' && value.trim()) {
      return value.trim().slice(0, 200);
    }
  }
  return '';
}

function collectWordEntries(value, found, seen, depth) {
  if (depth > 8 || value == null || typeof value !== 'object') {
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      collectWordEntries(item, found, seen, depth + 1);
    }
    return;
  }
  const word = readWord(value);
  if (word) {
    if (!seen.has(word)) {
      seen.add(word);
      found.push({ word, entry: value });
    }
    return;
  }
  for (const child of Object.values(value)) {
    collectWordEntries(child, found, seen, depth + 1);
  }
}

function wordRef(word) {
  return `${ADAPTER_ID}@law=word:${encodeURIComponent(word)}`;
}

function ruleRef(keyword) {
  return `${ADAPTER_ID}@law=rule:${encodeURIComponent(keyword)}`;
}

function entryText(word, entry) {
  const parts = [];
  for (const [key, value] of Object.entries(entry)) {
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      const text = oneLine(value);
      if (text) {
        parts.push(`${key}：${clip(text, 160)}`);
      }
    }
  }
  return clip(parts.join('；') || `词条：${word}`, 500);
}

function resultsFromWords(payload, limit) {
  const found = [];
  collectWordEntries(payload, found, new Set(), 0);
  return found.slice(0, limit).map(({ word, entry }) => ({
    ref: wordRef(word),
    text: entryText(word, entry)
  }));
}

function hasData(value) {
  if (value == null) {
    return false;
  }
  if (typeof value === 'string') {
    return value.trim().length > 0;
  }
  if (Array.isArray(value)) {
    return value.some((item) => hasData(item));
  }
  if (typeof value === 'object') {
    return Object.values(value).some((item) => hasData(item));
  }
  return true;
}

function isStructured(value) {
  return value != null && typeof value === 'object';
}

function normalizeQuery(query) {
  return String(query ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
}

function searchLimit(options) {
  const value = Number(options?.recallLimit);
  if (!Number.isFinite(value) || value <= 0) {
    return 10;
  }
  return Math.min(Math.floor(value), 50);
}

async function tryExplain(ctx, query) {
  if (query.length > 80) {
    return undefined;
  }
  try {
    const data = await callPayload(ctx, EXPLAIN_TOOL, { word: query });
    return hasData(data) ? data : undefined;
  } catch {
    return undefined;
  }
}

function failedSearch(started, message) {
  return {
    ok: false,
    latencyMs: Date.now() - started,
    error: { kind: 'api', message }
  };
}

export const engine = {
  id: SEARCH_ENGINE_ID,
  group: 'gateway.search',
  name: 'chinese-ad-copy-compliance-checker',
  displayName: '广告合规规则检索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['广告法', '医疗', '国家级']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        if (options?.signal?.aborted) {
          return failedSearch(started, '请求已取消');
        }
        const q = normalizeQuery(query);
        if (!q) {
          return failedSearch(started, '查询不能为空');
        }
        const limit = searchLimit(options);
        const payload = await callPayload(ctx, WORDS_TOOL, { rule: q });
        let results = resultsFromWords(payload, limit);
        if (!results.length) {
          const detail = await tryExplain(ctx, q);
          if (detail !== undefined) {
            results = [{
              ref: wordRef(q),
              text: clip(`「${q}」：${oneLine(detail)}`, 600)
            }];
          }
        }
        if (!results.length && isStructured(payload)) {
          results = [{
            ref: ruleRef(q),
            text: clip(`规则筛选「${q}」：${oneLine(payload)}`, 600)
          }];
        }
        return {
          ok: true,
          latencyMs: Date.now() - started,
          results: results.slice(0, limit)
        };
      } catch (error) {
        return failedSearch(started, error?.message || '搜索失败');
      }
    }
  }
};
