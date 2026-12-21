const ADAPTER_ID = 'japanese-law-diet-records-e-gov-c85e82bc';

const AUTH_ERROR_RE = /(unauthori[sz]ed|forbidden|api[ _-]?key|credential|認証|401|403)/i;
const NOT_FOUND_ERROR_RE = /(見つかりません|該当しません|該当なし|not found|no such)/i;
const LAW_TEXT_NOT_FOUND_RE = /(見つかりません|該当しません|該当なし|not found)/i;
const LAW_ID_RE = /\b\d{3}[A-Z]\d{11}\b/;

function invalidRef(message) {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function notFound(message) {
  return Object.assign(new Error(message), { code: 'OBJECT_NOT_FOUND' });
}

function contentText(result) {
  if (!Array.isArray(result?.content)) return '';
  return result.content
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
}

function upstreamError(result) {
  const message = contentText(result) || '上游工具调用失败';
  const error = new Error(message);
  if (AUTH_ERROR_RE.test(message)) error.code = 'OBJECT_AUTH_REQUIRED';
  else if (NOT_FOUND_ERROR_RE.test(message)) error.code = 'OBJECT_NOT_FOUND';
  return error;
}

function parseJsonText(text) {
  if (!/^[\[{]/.test(text)) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function asObject(value) {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  if (Array.isArray(value)) return { items: value };
  return { value };
}

function decodeResult(result) {
  if (result?.structuredContent !== undefined && result?.structuredContent !== null) {
    return asObject(result.structuredContent);
  }
  const text = contentText(result);
  if (!text) throw new Error('上游返回空内容');
  return asObject(parseJsonText(text) ?? { text });
}

async function callTool(ctx, tool, args) {
  const result = await ctx.mcp.call(tool, args);
  if (result?.isError) throw upstreamError(result);
  return decodeResult(result);
}

function isEmptyLawResult(data) {
  if (data.found === false) return true;
  if (typeof data.text === 'string' && LAW_TEXT_NOT_FOUND_RE.test(data.text)) return true;
  return ['laws', 'matches', 'results', 'items'].some(
    (key) => Array.isArray(data[key]) && data[key].length === 0,
  );
}

function firstLawRecord(data) {
  for (const key of ['law', 'laws', 'matches', 'results', 'items']) {
    const value = data[key];
    if (Array.isArray(value) && value.length > 0) return value[0];
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  }
  return null;
}

function extractLawId(data) {
  const direct = data.law_id ?? data.lawId;
  if (typeof direct === 'string') return direct;
  const first = firstLawRecord(data);
  const nested = first?.law_id ?? first?.lawId;
  if (typeof nested === 'string') return nested;
  if (typeof data.text === 'string') return LAW_ID_RE.exec(data.text)?.[0] ?? null;
  return null;
}

function lawRef(name) {
  return `${ADAPTER_ID}@law=${name}`;
}

function parseLawAddress(address) {
  const match = /^law=(.+)$/.exec(address);
  const name = match?.[1]?.trim();
  if (!name || /[\r\n]/.test(name)) throw invalidRef('法令地址格式应为 law=<法令名或略称>');
  return name;
}

function parseArticleAddress(address) {
  const match = /^article=([^:]+):([^:]+)$/.exec(address);
  const lawName = match?.[1]?.trim();
  const article = match?.[2]?.trim();
  if (!lawName || !article || /[\r\n]/.test(lawName + article)) {
    throw invalidRef('条文地址格式应为 article=<法令名或略称>:<条号>');
  }
  return { lawName, article };
}

function parseCitationAddress(address) {
  const match = /^citation=([^\r\n]+)$/.exec(address);
  const text = match?.[1]?.trim();
  if (!text) throw invalidRef('引用地址格式应为 citation=<法令引用文字>');
  return text;
}

async function findLaw(ctx, name) {
  const data = await callTool(ctx, 'find_law', { name, query: name });
  if (isEmptyLawResult(data)) throw notFound(`未找到法令：${name}`);
  return data;
}

async function resolveLaw(address, ctx) {
  const name = parseLawAddress(address);
  const data = await findLaw(ctx, name);
  return { type: 'law', data };
}

async function resolveArticle(address, ctx) {
  const { lawName, article } = parseArticleAddress(address);
  const lawData = await findLaw(ctx, lawName);
  const lawId = extractLawId(lawData);
  const data = await callTool(ctx, 'get_article', {
    law: lawName,
    law_id: lawId ?? lawName,
    article,
  });
  return {
    type: 'article',
    data,
    links: {
      law: { ref: lawRef(lawName), text: lawName },
    },
  };
}

async function resolveCitation(address, ctx) {
  const text = parseCitationAddress(address);
  const data = await callTool(ctx, 'verify_citations', { text });
  return { type: 'citation', data };
}

export async function resolve(address, _options, ctx) {
  if (typeof address !== 'string') throw invalidRef('地址必须是字符串');
  if (address.startsWith('law=')) return resolveLaw(address, ctx);
  if (address.startsWith('article=')) return resolveArticle(address, ctx);
  if (address.startsWith('citation=')) return resolveCitation(address, ctx);
  throw invalidRef('未知地址类型，应为 law、article 或 citation');
}
