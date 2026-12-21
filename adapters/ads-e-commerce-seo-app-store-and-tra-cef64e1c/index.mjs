const AUTH_PATTERN = /auth|token|unauthori[sz]ed|forbidden|401|403|login|oauth|credential/i;
const NOT_FOUND_PATTERN = /not found|404|不存在|no such/i;

function objectError(code, message) {
  return Object.assign(new Error(message), { code });
}

function invalidRef(message) {
  return objectError('OBJECT_INVALID_REF', message);
}

function upstreamError(message) {
  if (AUTH_PATTERN.test(message)) {
    return objectError('OBJECT_AUTH_REQUIRED', `需要 Apify 登录或有效令牌: ${message}`);
  }
  if (NOT_FOUND_PATTERN.test(message)) {
    return objectError('OBJECT_NOT_FOUND', `上游未找到对象: ${message}`);
  }
  return new Error(`上游读取失败: ${message}`);
}

function normalizeThrown(error) {
  if (error && typeof error.code === 'string' && error.code.startsWith('OBJECT_')) {
    return error;
  }
  const message = error && error.message ? error.message : String(error);
  if (message.startsWith('上游')) {
    return error instanceof Error ? error : new Error(message);
  }
  const mapped = upstreamError(message);
  return mapped.code ? mapped : new Error(message);
}

function resultText(result) {
  const content = Array.isArray(result && result.content) ? result.content : [];
  return content
    .map((part) => (part && typeof part.text === 'string' ? part.text : ''))
    .join('\n')
    .trim();
}

function parsePayload(result) {
  if (result && result.isError) {
    throw upstreamError(resultText(result) || '上游工具返回错误');
  }
  if (result && result.structuredContent !== undefined) {
    return result.structuredContent;
  }
  const text = resultText(result);
  if (!text) {
    throw new Error('上游未返回内容');
  }
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

async function call(ctx, source, input, signal) {
  const result = await ctx.mcp.call(source, input, { signal });
  return parsePayload(result);
}

function collectArray(payload, keys) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') return null;
  for (const key of keys) {
    if (Array.isArray(payload[key])) return payload[key];
  }
  if (Array.isArray(payload.data)) return payload.data;
  if (payload.data && typeof payload.data === 'object') {
    for (const key of keys) {
      if (Array.isArray(payload.data[key])) return payload.data[key];
    }
  }
  return null;
}

function isDate(value) {
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function transcriptText(value) {
  if (typeof value === 'string') return value.trim();
  if (Array.isArray(value)) {
    return value.map(segmentText).filter(Boolean).join('\n');
  }
  if (value && typeof value === 'object') {
    for (const key of ['transcript', 'text', 'content', 'caption']) {
      const text = transcriptText(value[key]);
      if (text) return text;
    }
    if (value.data !== undefined) return transcriptText(value.data);
  }
  return '';
}

function segmentText(segment) {
  if (typeof segment === 'string') return segment;
  if (!segment || typeof segment !== 'object') return '';
  return transcriptText(segment.text ?? segment.content ?? segment.transcript ?? '');
}

function segmentsOf(payload) {
  if (payload && Array.isArray(payload.segments)) return payload.segments;
  if (payload && Array.isArray(payload.transcript)) {
    return payload.transcript.some((item) => item && typeof item === 'object')
      ? payload.transcript
      : null;
  }
  return null;
}

function pdfText(payload) {
  if (typeof payload === 'string') return payload.trim();
  if (!payload || typeof payload !== 'object') return '';
  for (const key of ['text', 'fullText', 'content', 'markdown']) {
    if (typeof payload[key] === 'string' && payload[key].trim()) {
      return payload[key].trim();
    }
  }
  if (Array.isArray(payload.pages)) {
    return payload.pages.map(pageText).join('\n').trim();
  }
  if (payload.data !== undefined) return pdfText(payload.data);
  return '';
}

function pageText(page) {
  if (typeof page === 'string') return page;
  if (!page || typeof page !== 'object') return '';
  return typeof page.text === 'string'
    ? page.text
    : typeof page.content === 'string'
      ? page.content
      : '';
}

async function resolveStore(part, signal, ctx) {
  const match = /^shopify:([a-z0-9.-]+\.[a-z]{2,})$/i.exec(part);
  if (!match) throw invalidRef('store 地址应为 shopify:<域名>');
  const domain = match[1].toLowerCase();
  const storeUrl = `https://${domain}`;
  const payload = await call(ctx, 'apify_shopify_products', { storeUrl }, signal);
  const products = collectArray(payload, ['products', 'items', 'results']);
  if (!products) throw new Error('上游响应缺少商品数组');
  return {
    type: 'store',
    data: { platform: 'shopify', domain, storeUrl, products }
  };
}

async function resolveTranscript(part, signal, ctx) {
  const match = /^youtube:([A-Za-z0-9_-]{11})$/.exec(part);
  if (!match) throw invalidRef('transcript 地址应为 youtube:<11 位视频 ID>');
  const videoId = match[1];
  const url = `https://www.youtube.com/watch?v=${videoId}`;
  const payload = await call(ctx, 'apify_youtube_transcript', { url }, signal);
  const transcript = transcriptText(payload);
  if (!transcript) throw new Error('上游未返回转录文本');
  const data = { videoId, url, transcript };
  const segments = segmentsOf(payload);
  if (segments) data.segments = segments;
  return { type: 'transcript', data };
}

async function resolveFlight(part, signal, ctx) {
  const match = /^([A-Z]{3})-([A-Z]{3})-(\d{4}-\d{2}-\d{2})$/.exec(part);
  if (!match || !isDate(match[3])) {
    throw invalidRef('flight 地址应为 <出发机场>-<到达机场>-<YYYY-MM-DD>');
  }
  const [, origin, destination, departureDate] = match;
  const payload = await call(
    ctx,
    'apify_google_flights',
    { origin, destination, departureDate },
    signal
  );
  const offers = collectArray(payload, ['flights', 'offers', 'items', 'results']);
  if (!offers) throw new Error('上游响应缺少航班数组');
  return {
    type: 'flight',
    data: { origin, destination, departureDate, offers }
  };
}

async function resolvePdf(part, signal, ctx) {
  const url = part;
  if (!/^https?:\/\/\S+$/i.test(url)) {
    throw invalidRef('pdf 地址应为 http(s) PDF URL');
  }
  const payload = await call(ctx, 'apify_pdf_text', { url }, signal);
  const text = pdfText(payload);
  if (!text) throw new Error('上游未返回 PDF 文本');
  const data = { url, text };
  if (payload && typeof payload === 'object' && Array.isArray(payload.pages)) {
    data.pages = payload.pages;
  }
  return { type: 'pdf', data };
}

async function dispatch(address, signal, ctx) {
  if (address.startsWith('store=')) {
    return resolveStore(address.slice(6), signal, ctx);
  }
  if (address.startsWith('transcript=')) {
    return resolveTranscript(address.slice(11), signal, ctx);
  }
  if (address.startsWith('flight=')) {
    return resolveFlight(address.slice(7), signal, ctx);
  }
  if (address.startsWith('pdf=')) {
    return resolvePdf(address.slice(4), signal, ctx);
  }
  throw invalidRef('未知对象地址');
}

export async function resolve(address, options = {}, ctx) {
  try {
    if (typeof address !== 'string') throw invalidRef('对象地址必须是字符串');
    return await dispatch(address, options.signal, ctx);
  } catch (error) {
    throw normalizeThrown(error);
  }
}
