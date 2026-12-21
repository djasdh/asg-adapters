const ADAPTER = 'ai-smithery-blbl147-xhs-6fb778ed';
const TOOL_SEARCH = 'blbl147_xhs_search_notes';
const TOOL_NOTE = 'blbl147_xhs_get_note_content';

const NOTE_REF_RE = /^note=([0-9a-fA-F]{24})\?xsec_token=([^&\s]+)$/;
const SEARCH_ITEM_RE = /(\d+)\.\s+([^\n]+)\r?\n\s*点赞数[:：]\s*([^\n]+)\r?\n\s*链接[:：]\s*https?:\/\/www\.xiaohongshu\.com\/explore\/([0-9a-fA-F]{24})\?xsec_token=([^\s]+)/g;
const AUTH_RE = /cookie已失效|cookie无效|请先登录|登录失效|未登录/i;
const CONTENT_SEP = '\n内容:\n';
const COVER_SEP = '\n封面:\n';

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function messageOf(error) {
  return error?.message ?? String(error);
}

function textPart(part) {
  return part?.type === 'text' && typeof part.text === 'string' ? part.text : undefined;
}

function errorText(response) {
  const part = response?.content?.find?.(textPart);
  return part?.text ?? '上游工具返回错误';
}

function extractText(response) {
  if (!response) throw fail('OBJECT_INVALID_RESPONSE', '上游未返回结果');
  if (response.isError) throw fail('UPSTREAM_ERROR', errorText(response));
  const part = response.content?.find?.(textPart);
  if (part) return part.text;
  if (typeof response.structuredContent === 'string') return response.structuredContent;
  throw fail('OBJECT_INVALID_RESPONSE', '上游返回格式无法识别');
}

async function callText(ctx, source, args) {
  let response;
  try {
    response = await ctx.mcp.call(source, args);
  } catch (error) {
    throw fail('UPSTREAM_UNAVAILABLE', `调用上游 ${source} 失败：${messageOf(error)}`);
  }
  return extractText(response);
}

function assertAuthenticated(text) {
  if (AUTH_RE.test(text)) {
    throw fail('OBJECT_AUTH_REQUIRED', '小红书登录 Cookie 已失效或未配置，需要更新上游凭据');
  }
}

function normalizeQuery(query) {
  return String(query ?? '').trim();
}

function pickLimit(value) {
  if (Number.isInteger(value) && value > 0) return value;
  return 20;
}

function oneLine(value) {
  return String(value).replace(/\s+/g, ' ').trim();
}

function parseSearch(text) {
  const results = [];
  for (const match of text.matchAll(SEARCH_ITEM_RE)) {
    const [, , title, liked, noteId, token] = match;
    results.push({
      ref: `${ADAPTER}@note=${noteId}?xsec_token=${encodeURIComponent(token)}`,
      text: `${oneLine(title)}｜点赞 ${oneLine(liked)}｜https://www.xiaohongshu.com/explore/${noteId}`
    });
  }
  if (results.length === 0 && !text.includes('未找到')) {
    throw fail('OBJECT_INVALID_RESPONSE', '无法解析搜索结果');
  }
  return results;
}

function field(fields, key) {
  return typeof fields[key] === 'string' ? fields[key] : '';
}

function parseHead(head) {
  const fields = {};
  for (const line of head.split(/\r?\n/)) {
    const match = /^(标题|作者|发布时间|点赞数|评论数|收藏数|链接)[:：]\s*(.*)$/.exec(line);
    if (match) fields[match[1]] = match[2].trim();
  }
  return fields;
}

function splitBody(rest) {
  const index = rest.lastIndexOf(COVER_SEP);
  if (index < 0) return { body: rest.trim(), cover: '' };
  return {
    body: rest.slice(0, index).trim(),
    cover: rest.slice(index + COVER_SEP.length).trim()
  };
}

function parseNote(text, noteId, token, fallbackUrl) {
  const contentIndex = text.indexOf(CONTENT_SEP);
  if (contentIndex < 0) throw fail('OBJECT_INVALID_RESPONSE', '无法解析笔记正文');
  const fields = parseHead(text.slice(0, contentIndex));
  const { body, cover } = splitBody(text.slice(contentIndex + CONTENT_SEP.length));
  const title = field(fields, '标题');
  const link = field(fields, '链接');
  if (!title && !link) throw fail('OBJECT_INVALID_RESPONSE', '笔记响应缺少标题与链接');
  return {
    noteId,
    xsecToken: token,
    title,
    author: field(fields, '作者'),
    publishTime: field(fields, '发布时间'),
    likedCount: field(fields, '点赞数'),
    commentCount: field(fields, '评论数'),
    collectedCount: field(fields, '收藏数'),
    url: link || fallbackUrl,
    content: body,
    cover
  };
}

export async function resolve(address, _options, ctx) {
  const match = NOTE_REF_RE.exec(address);
  if (!match) throw fail('OBJECT_INVALID_REF', '地址格式应为 note=<24位笔记ID>?xsec_token=<令牌>');
  const noteId = match[1];
  let token;
  try {
    token = decodeURIComponent(match[2]);
  } catch {
    throw fail('OBJECT_INVALID_REF', 'xsec_token 编码无效');
  }
  const url = `https://www.xiaohongshu.com/explore/${noteId}?xsec_token=${encodeURIComponent(token)}`;
  const text = await callText(ctx, TOOL_NOTE, { url });
  assertAuthenticated(text);
  if (text.trim() === '获取失败') {
    throw fail('OBJECT_NOT_FOUND', '上游未能获取该笔记，可能笔记不存在或 xsec_token 已失效');
  }
  return { type: 'note', data: parseNote(text, noteId, token, url) };
}

export const engine = {
  id: 'gateway.search:ai-smithery-blbl147-xhs-6fb778ed',
  group: 'gateway.search',
  name: 'ai-smithery-blbl147-xhs-6fb778ed',
  displayName: '小红书笔记搜索',
  capabilities: () => [
    { category: 'general', requiresQuery: true, examples: ['旅行攻略', '秋冬穿搭'] }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const start = Date.now();
      const keyword = normalizeQuery(query);
      if (!keyword) {
        return { ok: false, latencyMs: Date.now() - start, error: { kind: 'api', message: '搜索关键词不能为空' } };
      }
      try {
        const text = await callText(ctx, TOOL_SEARCH, { keywords: keyword });
        assertAuthenticated(text);
        const results = parseSearch(text).slice(0, pickLimit(options?.recallLimit));
        return { ok: true, latencyMs: Date.now() - start, results };
      } catch (error) {
        return { ok: false, latencyMs: Date.now() - start, error: { kind: 'api', message: messageOf(error) } };
      }
    }
  }
};
