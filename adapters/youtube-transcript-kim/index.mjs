const TOOL = 'get_transcript';
const REF_PATTERN = /^transcript=([A-Za-z0-9_-]{10,11})(?:\?(.*))?$/;
const LANG_PATTERN = /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/;
const ALLOWED_PARAMS = new Set(['lang', 'timestamps', 'strip_ads']);

function invalidRef(message) {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function invalidUpstream(message) {
  return Object.assign(new Error(message), { code: 'OBJECT_UPSTREAM_INVALID' });
}

function parseFlag(query, name, fallback) {
  if (!query.has(name)) return fallback;
  const value = String(query.get(name)).toLowerCase();
  if (value === '1' || value === 'true') return true;
  if (value === '0' || value === 'false') return false;
  throw invalidRef(`参数 ${name} 只能是 1、0、true 或 false`);
}

function parseLanguage(query) {
  if (!query.has('lang')) return 'en';
  const lang = String(query.get('lang')).trim();
  if (!LANG_PATTERN.test(lang)) {
    throw invalidRef('参数 lang 应为合法的语言代码，例如 en、ko、zh-Hans、pt-BR');
  }
  return lang;
}

function parseQuery(raw) {
  const query = new URLSearchParams(raw ?? '');
  for (const key of query.keys()) {
    if (!ALLOWED_PARAMS.has(key)) {
      throw invalidRef(`不支持的地址参数: ${key}`);
    }
  }
  return query;
}

function parseRef(address) {
  if (typeof address !== 'string') throw invalidRef('地址必须是字符串');
  const match = REF_PATTERN.exec(address);
  if (!match) {
    throw invalidRef('地址应形如 transcript=<YouTube视频ID>[?lang=en&timestamps=1&strip_ads=0]');
  }
  const query = parseQuery(match[2]);
  return {
    videoId: match[1],
    options: {
      lang: parseLanguage(query),
      includeTimestamps: parseFlag(query, 'timestamps', false),
      stripAds: parseFlag(query, 'strip_ads', true)
    }
  };
}

function textOfBlock(block) {
  if (!block || block.type !== 'text' || typeof block.text !== 'string') return '';
  return block.text.trim();
}

function upstreamMessage(result) {
  const blocks = result && Array.isArray(result.content) ? result.content : [];
  let message = '';
  for (const block of blocks) {
    const text = textOfBlock(block);
    if (text) message += (message ? ' ' : '') + text;
  }
  return message || '上游字幕工具返回错误';
}

function upstreamError(result) {
  const message = upstreamMessage(result);
  const notFound = /unavailable|no transcript|captions|not available/i.test(message);
  const code = notFound ? 'OBJECT_NOT_FOUND' : 'OBJECT_UPSTREAM_ERROR';
  return Object.assign(new Error(message), { code });
}

function extractText(result, structured) {
  const blocks = Array.isArray(result.content) ? result.content : [];
  for (const block of blocks) {
    const text = textOfBlock(block);
    if (text) return text;
  }
  if (typeof structured.content === 'string' && structured.content.trim()) {
    return structured.content.trim();
  }
  throw invalidUpstream('上游返回了空的字幕内容');
}

function extractPayload(result) {
  if (!result || result.isError) throw upstreamError(result);
  const structured = result.structuredContent;
  if (!structured || typeof structured !== 'object' || Array.isArray(structured)) {
    throw invalidUpstream('上游未返回结构化字幕数据');
  }
  return {
    text: extractText(result, structured),
    meta: typeof structured.meta === 'string' ? structured.meta : ''
  };
}

function parseMeta(meta) {
  const parts = typeof meta === 'string' ? meta.split(' | ') : [];
  if (parts.length < 5) return {};
  const publishDate = parts.pop();
  const viewCount = parts.pop();
  const subscriberCount = parts.pop();
  const author = parts.pop();
  const title = parts.join(' | ');
  return { title, author, subscriberCount, viewCount, publishDate };
}

function buildData(videoId, options, payload) {
  return {
    videoId,
    requestedLanguage: options.lang,
    includeTimestamps: options.includeTimestamps,
    stripAds: options.stripAds,
    text: payload.text,
    meta: payload.meta,
    ...parseMeta(payload.meta)
  };
}

export async function resolve(address, runtime = {}, ctx) {
  const { videoId, options } = parseRef(address);
  const result = await ctx.mcp.call(
    TOOL,
    {
      url: videoId,
      lang: options.lang,
      include_timestamps: options.includeTimestamps,
      strip_ads: options.stripAds
    },
    { signal: runtime?.signal }
  );
  const payload = extractPayload(result);
  return { type: 'transcript', data: buildData(videoId, options, payload) };
}
