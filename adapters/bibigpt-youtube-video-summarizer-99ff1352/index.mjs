const ADAPTER_ID = 'bibigpt-youtube-video-summarizer-99ff1352';

const TOOLS = Object.freeze({
  video: 'summarize_video',
  chapter: 'summarize_by_chapter',
  transcript: 'get_subtitle',
});

function fail(message, code) {
  throw Object.assign(new Error(message), { code });
}

function invalidRef() {
  return fail(
    '地址无效：应为 video=、chapter= 或 transcript= 后接 URL 编码的 http(s) 页面地址',
    'OBJECT_INVALID_REF',
  );
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function parseAddress(address) {
  const match = /^([a-z]+)=(.+)$/.exec(address ?? '');
  if (!match || !Object.prototype.hasOwnProperty.call(TOOLS, match[1])) invalidRef();

  let url;
  try {
    url = decodeURIComponent(match[2]);
  } catch {
    invalidRef();
  }

  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    invalidRef();
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') invalidRef();
  return { type: match[1], url };
}

function responseText(response) {
  if (!response || !Array.isArray(response.content)) return '';
  return response.content
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n');
}

function errorFromTool(response) {
  const message = (responseText(response) || '上游工具返回错误').slice(0, 500);
  let code = 'OBJECT_UPSTREAM_ERROR';

  if (/unauthori[sz]ed|authentication|oauth|sign[ -]?in|login|\b401\b|登录|授权|鉴权/i.test(message)) {
    code = 'OBJECT_AUTH_REQUIRED';
  } else if (/not[ -]?found|\b404\b|不存在|未找到/i.test(message)) {
    code = 'OBJECT_NOT_FOUND';
  }

  return Object.assign(new Error(message), { code });
}

function normalizePayload(url, payload) {
  if (typeof payload === 'string') {
    const text = payload.trim();
    if (!text) fail('上游返回了空内容', 'OBJECT_UPSTREAM_INVALID');

    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      return { url, content: text };
    }
    if (typeof parsed === 'string') return { url, content: parsed };
    return normalizePayload(url, parsed);
  }

  if (Array.isArray(payload)) return { url, items: payload };

  if (isRecord(payload)) {
    if (Object.keys(payload).length === 0) {
      fail('上游返回了空对象', 'OBJECT_UPSTREAM_INVALID');
    }
    return { ...payload, url };
  }

  fail('上游响应不是可用的对象或文本', 'OBJECT_UPSTREAM_INVALID');
}

function parseResponse(url, response) {
  if (response?.isError) throw errorFromTool(response);

  const structured = response?.structuredContent;
  const hasStructured = structured !== undefined
    && structured !== null
    && !(isRecord(structured) && Object.keys(structured).length === 0);

  if (hasStructured) return normalizePayload(url, structured);

  const text = responseText(response).trim();
  if (!text) fail('上游未返回可解析内容', 'OBJECT_UPSTREAM_INVALID');

  let payload;
  try {
    payload = JSON.parse(text);
  } catch {
    return normalizePayload(url, text);
  }
  return normalizePayload(url, payload);
}

async function fetchObject(type, url, ctx) {
  const response = await ctx.mcp.call(TOOLS[type], { url });
  return parseResponse(url, response);
}

function makeRef(type, url) {
  return `${ADAPTER_ID}@${type}=${encodeURIComponent(url)}`;
}

function linksFor(type, url) {
  if (type !== 'video') return undefined;
  return {
    transcript: {
      ref: makeRef('transcript', url),
      text: '查看该视频或播客的字幕',
    },
    chapters: {
      ref: makeRef('chapter', url),
      text: '查看该视频或播客的分章摘要',
    },
  };
}

export async function resolve(address, _options, ctx) {
  const { type, url } = parseAddress(address);
  const data = await fetchObject(type, url, ctx);
  const result = { type, data };
  const links = linksFor(type, url);
  if (links) result.links = links;
  return result;
}
