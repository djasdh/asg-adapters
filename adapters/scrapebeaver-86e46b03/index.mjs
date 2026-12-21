const OBJECTS = Object.freeze({
  news: { tool: 'google_news', label: '新闻' },
  image: { tool: 'google_images', label: '图片' },
  video: { tool: 'google_videos', label: '视频' }
});

const AUTH_RE = /(401|403|unauthori[sz]ed|forbidden|invalid\s+api\s*key|missing\s+api\s*key|api\s*key|credential)/i;
const MAX_QUERY_LENGTH = 1000;

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function firstText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  const part = content.find((item) => item && item.type === 'text' && typeof item.text === 'string');
  return part ? part.text : '';
}

function authError() {
  return fail('OBJECT_AUTH_REQUIRED', '读取需要有效的 ScrapeBeaver API Key，请设置 SCRAPEBEAVER_API_KEY');
}

function throwUpstreamError(result, fallback) {
  const detail = firstText(result).slice(0, 300);
  if (AUTH_RE.test(detail)) throw authError();
  throw fail('OBJECT_FETCH_FAILED', detail ? `${fallback}：${detail}` : fallback);
}

function parsePayload(result) {
  if (!result || result.isError) throwUpstreamError(result, '上游读取失败');

  if (result.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }

  const text = firstText(result);
  if (!text) throw fail('OBJECT_FETCH_FAILED', '上游未返回可解析的数据');

  try {
    const parsed = JSON.parse(text);
    if (parsed === null || parsed === undefined) throw new Error('empty');
    return parsed;
  } catch {
    throw fail('OBJECT_FETCH_FAILED', '上游返回的文本不是有效 JSON');
  }
}

function parseAddress(address) {
  const match = /^(news|image|video)=(.+)$/.exec(address);
  if (!match) throw fail('OBJECT_INVALID_REF', '地址应为 news=、image= 或 video= 后接查询词');

  let query;
  try {
    query = decodeURIComponent(match[2]).trim();
  } catch {
    throw fail('OBJECT_INVALID_REF', '查询词的 URL 编码无效');
  }

  if (!query) throw fail('OBJECT_INVALID_REF', '查询词不能为空');
  if (query.length > MAX_QUERY_LENGTH) throw fail('OBJECT_INVALID_REF', '查询词过长');
  return { type: match[1], query };
}

async function callUpstream(ctx, type, query) {
  const spec = OBJECTS[type];
  let result;

  try {
    result = await ctx.mcp.call(spec.tool, { query });
  } catch (error) {
    const message = String(error?.message ?? error ?? '');
    if (AUTH_RE.test(message)) throw authError();
    throw fail('OBJECT_FETCH_FAILED', `上游${spec.label}调用失败${message ? `：${message.slice(0, 200)}` : ''}`);
  }

  return parsePayload(result);
}

export async function resolve(address, options, ctx) {
  const { type, query } = parseAddress(address);
  const result = await callUpstream(ctx, type, query);
  return { type, data: { query, result } };
}
