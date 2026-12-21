const ADAPTER_ID = 'china-law-50ca84c0';

const TOOLS = Object.freeze({
  searchStatutes: 'china_law_50ca84c0_search_statutes',
  getArticle: 'china_law_50ca84c0_get_article',
  verifyCitation: 'china_law_50ca84c0_verify_citation'
});

const REF_PATTERN = /^(law|citation)=([^#]+)#([^#]+)$/;
const LAW_KEYS = ['law', 'law_name', 'lawName', 'statute'];
const ARTICLE_KEYS = ['article_no', 'article_number', 'articleNo', 'number', 'no'];
const TEXT_KEYS = ['text', 'content', 'article_text', 'body', 'snippet', 'summary'];
const RESULT_ARRAY_KEYS = ['results', 'items', 'articles', 'matches', 'data'];
const EMPTY_HEADING = Object.freeze({ law: '', article: '', rest: '' });

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function hasValue(value) {
  return value !== undefined && value !== null && value !== '';
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function oneLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function firstValue(object, keys) {
  for (const key of keys) {
    const value = object[key];
    if (hasValue(value)) return value;
  }
  return '';
}

function valueOr(first, second) {
  if (hasValue(first)) return first;
  if (hasValue(second)) return second;
  return '';
}

function cleanLaw(value) {
  return oneLine(value).replace(/^《|》$/g, '').trim();
}

function cleanArticle(value) {
  return oneLine(value).replace(/^第\s*/, '').replace(/\s*条$/, '').trim();
}

function makeRef(type, law, article) {
  const cleanLawName = cleanLaw(law);
  const cleanArticleNo = cleanArticle(article);
  if (!cleanLawName || !cleanArticleNo) return null;
  if (cleanLawName.includes('#') || cleanArticleNo.includes('#')) return null;
  return `${type}=${cleanLawName}#${cleanArticleNo}`;
}

function getText(result) {
  const blocks = Array.isArray(result && result.content) ? result.content : [];
  return blocks
    .filter((block) => block && block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('\n')
    .trim();
}

function parsePayload(result) {
  if (result && result.structuredContent && typeof result.structuredContent === 'object') {
    return result.structuredContent;
  }
  const text = getText(result);
  if (!text) throw fail('OBJECT_INVALID_RESPONSE', '上游未返回可解析内容');
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function looksNotFound(message) {
  return /(?:未找到|没有找到|未检索到|不存在|not found|no such|does not exist)/i.test(String(message || ''));
}

async function callTool(ctx, toolName, args) {
  const result = await ctx.mcp.call(toolName, args);
  if (result && result.isError) {
    const message = getText(result) || '上游工具返回错误';
    const code = looksNotFound(message) ? 'OBJECT_NOT_FOUND' : 'UPSTREAM_ERROR';
    throw fail(code, message);
  }
  return parsePayload(result);
}

function assertNotMissing(text) {
  const head = oneLine(text).slice(0, 160);
  if (/^(?:未找到|没有找到|未检索到|找不到)/.test(head)) {
    throw fail('OBJECT_NOT_FOUND', head);
  }
  if (/^article\s+not\s+found/i.test(head)) {
    throw fail('OBJECT_NOT_FOUND', head);
  }
}

function articleData(raw, law, article) {
  if (typeof raw === 'string') {
    assertNotMissing(raw);
    return { law, article_no: article, text: raw };
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw fail('OBJECT_INVALID_RESPONSE', '法条返回格式无法识别');
  }
  if (raw.found === false || raw.exists === false) {
    throw fail('OBJECT_NOT_FOUND', `${law}未找到第 ${article} 条`);
  }
  return { law, article_no: article, ...raw };
}

function parseBool(value) {
  const normalized = String(value).trim().toLowerCase();
  if (['true', '1', 'yes', '是', '有效', '存在', '通过'].includes(normalized)) return true;
  if (['false', '0', 'no', '否', '无效', '不存在', '未通过'].includes(normalized)) return false;
  return undefined;
}

function parseVerifiedText(text) {
  const labeled = /\b(?:verified|valid|exists|is[_-]?valid)\s*[=:：]\s*(true|false|yes|no|是|否|有效|无效|存在|不存在)/i.exec(text);
  if (labeled) return parseBool(labeled[1]);
  if (/(?:无效|不存在|未找到|未通过|不通过|错误|编造|fake|invalid|not found|false)/i.test(text)) return false;
  if (/(?:有效|存在|通过|正确|verified|valid|true)/i.test(text)) return true;
  return undefined;
}

function pickVerifiedField(raw) {
  for (const key of ['verified', 'valid', 'exists', 'is_valid', 'isVerified']) {
    const value = raw[key];
    if (typeof value === 'boolean') return value;
    const parsed = parseBool(value);
    if (parsed !== undefined) return parsed;
  }
  return undefined;
}

function pickVerified(raw) {
  if (typeof raw === 'string') return parseVerifiedText(raw);
  if (!isPlainObject(raw)) return undefined;
  return pickVerifiedField(raw);
}

function citationData(raw, law, article) {
  const verified = pickVerified(raw);
  if (typeof verified !== 'boolean') {
    throw fail('OBJECT_INVALID_RESPONSE', '无法识别引用核验结果');
  }
  if (typeof raw === 'string') {
    return { law, article_no: article, verified, message: raw };
  }
  if (isPlainObject(raw)) {
    return { law, article_no: article, ...raw, verified };
  }
  return { law, article_no: article, verified };
}

function parseAddress(address) {
  const match = REF_PATTERN.exec(address);
  if (!match) {
    throw fail('OBJECT_INVALID_REF', '地址应为 law=<法律名>#<条号> 或 citation=<法律名>#<条号>');
  }
  const law = match[2].trim();
  const article = match[3].trim();
  if (!law || !article) throw fail('OBJECT_INVALID_REF', '法律名称和条号均不能为空');
  return { type: match[1], law, article };
}

export async function resolve(address, _options, ctx) {
  const target = parseAddress(address);
  if (target.type === 'law') {
    const raw = await callTool(ctx, TOOLS.getArticle, {
      law: target.law,
      article_no: target.article
    });
    return { type: 'law', data: articleData(raw, target.law, target.article) };
  }
  const raw = await callTool(ctx, TOOLS.verifyCitation, {
    law: target.law,
    article_no: target.article
  });
  return { type: 'citation', data: citationData(raw, target.law, target.article) };
}

function parseHeading(text) {
  const cleaned = oneLine(text)
    .replace(/^[-*•]\s*/, '')
    .replace(/^\d+[.、)）]\s*/, '')
    .replace(/^【\s*/, '');
  const match = /^《?(.+?)》?\s*(第\s*[零〇一二三四五六七八九十百千万两0-9]+\s*条|[0-9]+\s*条?)\s*[:：\-—]?\s*(.*)$/.exec(cleaned);
  if (!match) return null;
  const law = cleanLaw(match[1]);
  const article = cleanArticle(match[2]);
  if (!law || !article || law.length > 80 || /[，。；]/.test(law)) return null;
  const rest = match[3].replace(/^[】\]\s:：\-—]+/, '').trim();
  return { law, article, rest };
}

function finishSearch(current) {
  return {
    law: current.law,
    article: current.article,
    text: oneLine(current.parts.join(' '))
  };
}

function parseSearchText(text) {
  const entries = [];
  let current = null;
  for (const rawLine of String(text).split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const heading = parseHeading(line);
    if (heading) {
      if (current) entries.push(finishSearch(current));
      current = {
        law: heading.law,
        article: heading.article,
        parts: heading.rest ? [heading.rest] : []
      };
    } else if (current) {
      current.parts.push(line);
    }
  }
  if (current) entries.push(finishSearch(current));
  return entries;
}

function fromSearchRecord(record) {
  if (!isPlainObject(record)) return null;
  const title = typeof record.title === 'string' ? record.title : '';
  const heading = parseHeading(title) || EMPTY_HEADING;
  const law = cleanLaw(valueOr(firstValue(record, LAW_KEYS), heading.law));
  const article = cleanArticle(valueOr(firstValue(record, ARTICLE_KEYS), heading.article));
  if (!law || !article) return null;
  const body = valueOr(firstValue(record, TEXT_KEYS), heading.rest);
  return { law, article, text: oneLine(body) };
}

function mapSearchRecords(records) {
  return records.map(fromSearchRecord).filter(Boolean);
}

function arrayRecords(raw) {
  if (Array.isArray(raw)) return raw;
  if (!isPlainObject(raw)) return null;
  for (const key of RESULT_ARRAY_KEYS) {
    if (Array.isArray(raw[key])) return raw[key];
  }
  return null;
}

function parseEmbeddedText(raw) {
  const text = firstValue(raw, ['text', 'content', 'message']);
  if (typeof text !== 'string' || !text) return [];
  return parseSearchText(text);
}

function searchEntries(raw) {
  if (typeof raw === 'string') return parseSearchText(raw);
  const records = arrayRecords(raw);
  if (records) return mapSearchRecords(records);
  if (!isPlainObject(raw)) return [];
  const single = fromSearchRecord(raw);
  if (single) return [single];
  return parseEmbeddedText(raw);
}

function normalizeLimit(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return 5;
  return Math.min(Math.floor(number), 10);
}

function requestedLimit(options) {
  return normalizeLimit(options && options.recallLimit);
}

function resultText(entry) {
  const heading = `${entry.law} 第${entry.article}条`;
  return entry.text ? oneLine(`${heading} ${entry.text}`) : heading;
}

async function performSearch(query, options, ctx) {
  const text = oneLine(query);
  if (!text) throw fail('SEARCH_INVALID_QUERY', '查询内容不能为空');
  const limit = requestedLimit(options);
  const raw = await callTool(ctx, TOOLS.searchStatutes, { query: text, top_k: limit });
  const entries = searchEntries(raw);
  const results = [];
  const seen = new Set();
  for (const entry of entries) {
    const ref = makeRef('law', entry.law, entry.article);
    if (!ref || seen.has(ref)) continue;
    seen.add(ref);
    results.push({ ref: `${ADAPTER_ID}@${ref}`, text: resultText(entry) });
    if (results.length >= limit) break;
  }
  return results;
}

export const engine = {
  id: 'gateway.search:china-law-50ca84c0',
  group: 'gateway.search',
  name: 'china-law-50ca84c0',
  displayName: '中国法律条文检索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['外卖吃出异物能退吗', '同事借我钱不还怎么办']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const results = await performSearch(query, options, ctx);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        const kind = error && error.code === 'SEARCH_INVALID_QUERY' ? 'invalid_query' : 'api';
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind, message }
        };
      }
    }
  }
};
