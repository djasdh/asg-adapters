const ADAPTER_ID = 'yibeigen-blogdistiller-53192239';
const SRC_FETCH_ARTICLE = 'yibeigen_blogdistiller_fetch_article';
const SRC_SEARCH_CACHED = 'yibeigen_blogdistiller_search_cached_articles';
const SRC_LIST_PLATFORMS = 'yibeigen_blogdistiller_list_platforms';

const PLATFORM_IDS = new Set([
  'wechat', 'zhihu', 'weibo', 'sina_blog', 'jianshu', 'sohu',
  'baijiahao', 'csdn', '51cto', 'juejin', 'cnblogs', 'custom_urls'
]);

const MAX_ARTICLE_CHARS = 30000;
const DEFAULT_SEARCH_LIMIT = 10;
const MAX_SEARCH_LIMIT = 100;
const FAILURE_MARKERS = ['抓取失败', '内容获取异常', '内容提取失败'];

function withCode(message, code) {
  const err = new Error(message);
  err.code = code;
  return err;
}

function cleanErrorMessage(err) {
  const raw = err && typeof err === 'object' && 'message' in err ? err.message : String(err ?? '');
  return String(raw).replace(/\s+/g, ' ').trim().slice(0, 500) || '未知错误';
}

function classifyCode(message) {
  const text = String(message || '');
  if (/登录|login|auth|cookie|z_c0|\bSUB\b|未授权|401|403/i.test(text)) {
    return 'OBJECT_AUTH_REQUIRED';
  }
  if (/不存在|未找到|not found|404|已删除|删除|失效/.test(text)) {
    return 'OBJECT_NOT_FOUND';
  }
  return 'OBJECT_FETCH_FAILED';
}

function normalizeResolveError(err) {
  if (err && typeof err === 'object' && typeof err.code === 'string' && err.code) {
    return err;
  }
  const msg = cleanErrorMessage(err);
  return withCode(msg, classifyCode(msg));
}

function throwIfAborted(signal) {
  if (signal && signal.aborted) {
    throw new Error('请求已取消');
  }
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function contentPartText(part) {
  if (typeof part === 'string') return part;
  return isRecord(part) && typeof part.text === 'string' ? part.text : '';
}

function resultText(result) {
  if (typeof result === 'string') return result;
  if (!isRecord(result)) return '';
  if (Array.isArray(result.content)) {
    return result.content.map(contentPartText).filter(Boolean).join('\n');
  }
  return typeof result.text === 'string' ? result.text : '';
}

async function callRaw(ctx, source, args) {
  const result = await ctx.mcp.call(source, args);
  if (result && result.isError) {
    throw new Error(resultText(result) || `上游工具 ${source} 调用失败`);
  }
  const text = resultText(result);
  let structured = null;
  if (isRecord(result) && result.structuredContent != null) {
    structured = result.structuredContent;
  } else if (isRecord(result) && !('content' in result) && !('isError' in result)) {
    structured = result;
  }
  return { structured, text };
}

function tryParseJson(text) {
  if (typeof text !== 'string' || !text.trim()) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function toRecord(value) {
  if (isRecord(value)) return value;
  if (typeof value === 'string') {
    const parsed = tryParseJson(value);
    return isRecord(parsed) ? parsed : {};
  }
  return {};
}

async function callJson(ctx, source, args) {
  const raw = await callRaw(ctx, source, args);
  const candidates = [raw.structured, raw.text];
  for (const candidate of candidates) {
    if (isRecord(candidate) || Array.isArray(candidate)) return candidate;
    if (typeof candidate === 'string') {
      const parsed = tryParseJson(candidate);
      if (isRecord(parsed) || Array.isArray(parsed)) return parsed;
    }
  }
  throw new Error(`上游工具 ${source} 未返回可解析的 JSON`);
}

function fullRef(address) {
  return `${ADAPTER_ID}@${address}`;
}

function articleRef(url, offset = 0) {
  const suffix = offset > 0 ? `&offset=${offset}` : '';
  return fullRef(`article=${encodeURIComponent(url)}${suffix}`);
}

function modelRef(platformId) {
  return fullRef(`model=${encodeURIComponent(platformId)}`);
}

function parseArticleAddress(rest) {
  const match = /^([^&]+)(?:&offset=(\d+))?$/.exec(rest);
  if (!match) {
    throw withCode('文章地址格式无效，应为 article=<URL编码的文章URL>[&offset=数字]', 'OBJECT_INVALID_REF');
  }
  let url;
  try {
    url = decodeURIComponent(match[1]);
  } catch {
    throw withCode('文章 URL 的编码无效', 'OBJECT_INVALID_REF');
  }
  if (!/^https?:\/\//i.test(url)) {
    throw withCode('文章 URL 必须使用 http 或 https', 'OBJECT_INVALID_REF');
  }
  const offset = match[2] === undefined ? 0 : Number(match[2]);
  if (!Number.isSafeInteger(offset) || offset < 0) {
    throw withCode('文章 offset 必须是非负整数', 'OBJECT_INVALID_REF');
  }
  return { url, offset };
}

function parseModelAddress(rest) {
  let id;
  try {
    id = decodeURIComponent(rest);
  } catch {
    throw withCode('平台标识的编码无效', 'OBJECT_INVALID_REF');
  }
  if (!PLATFORM_IDS.has(id)) {
    throw withCode(`未知平台模型：${id}`, 'OBJECT_INVALID_REF');
  }
  return id;
}

function computeNextOffset(meta, offset, content) {
  const rawNext = Number(meta.next_offset);
  if (Number.isFinite(rawNext) && rawNext > offset) {
    return rawNext;
  }
  if (meta.truncated === true && content.length > 0) {
    return offset + content.length;
  }
  return null;
}

function buildArticleData(input) {
  const { url, offset, content, meta, nextOffset } = input;
  return {
    url: typeof meta.url === 'string' && meta.url ? meta.url : url,
    title: typeof meta.title === 'string' ? meta.title : '',
    author: meta.author ?? null,
    platform: meta.platform ?? null,
    publish_time: meta.publish_time ?? null,
    content,
    content_format: 'markdown',
    offset,
    truncated: meta.truncated === true || nextOffset !== null,
    next_offset: nextOffset,
    total_chars: meta.total_chars ?? null,
    from_cache: meta.from_cache ?? null,
    metadata: meta
  };
}

function looksLikePlaceholder(content) {
  const text = String(content || '').trim();
  if (!text) return true;
  if (text.length > 300) return false;
  return FAILURE_MARKERS.some((marker) => text.includes(marker));
}

function buildArticleLinks(meta, url, nextOffset) {
  const links = {};
  const platformId = typeof meta.platform === 'string' ? meta.platform : '';
  if (platformId && PLATFORM_IDS.has(platformId)) {
    links.platform = {
      ref: modelRef(platformId),
      text: `平台能力模型：${platformId}`
    };
  }
  if (nextOffset !== null) {
    links.next = {
      ref: articleRef(url, nextOffset),
      text: '继续读取后续正文'
    };
  }
  return links;
}

async function resolveArticle(rest, ctx) {
  const { url, offset } = parseArticleAddress(rest);
  const args = {
    url,
    platform: 'auto',
    enable_noise_filter: true,
    remove_image_watermark: true,
    include_images: true,
    use_cache: true,
    force_refresh: false,
    offset,
    max_chars: MAX_ARTICLE_CHARS
  };
  const raw = await callRaw(ctx, SRC_FETCH_ARTICLE, args);
  const meta = toRecord(raw.structured);
  const content = raw.text || '';
  if (meta.is_failed === true) {
    const reason = meta.error_reason || '上游标记该文章抓取失败';
    throw withCode(cleanErrorMessage(reason), classifyCode(reason));
  }
  if (looksLikePlaceholder(content)) {
    const msg = `上游返回占位失败文案：${cleanErrorMessage(content)}`;
    throw withCode(msg, classifyCode(content));
  }
  const nextOffset = computeNextOffset(meta, offset, content);
  const data = buildArticleData({ url, offset, content, meta, nextOffset });
  const links = buildArticleLinks(meta, url, nextOffset);
  if (Object.keys(links).length === 0) {
    return { type: 'article', data };
  }
  return { type: 'article', data, links };
}

async function resolveModel(platformId, ctx) {
  const raw = await callJson(ctx, SRC_LIST_PLATFORMS, {});
  if (!isRecord(raw)) {
    throw new Error('上游 list_platforms 返回结构异常');
  }
  const platforms = Array.isArray(raw.platforms) ? raw.platforms : [];
  const platform = platforms.find((item) => isRecord(item) && item.id === platformId);
  if (!platform) {
    throw withCode(`上游未返回平台模型：${platformId}`, 'OBJECT_NOT_FOUND');
  }
  return {
    type: 'model',
    data: {
      ...platform,
      environment: raw.environment ?? null
    }
  };
}

async function resolveAddress(address, ctx) {
  if (address.startsWith('article=')) {
    return resolveArticle(address.slice('article='.length), ctx);
  }
  if (address.startsWith('model=')) {
    return resolveModel(parseModelAddress(address.slice('model='.length)), ctx);
  }
  throw withCode(`未知地址：${address.slice(0, 120)}`, 'OBJECT_INVALID_REF');
}

export async function resolve(address, options, ctx) {
  try {
    throwIfAborted(options?.signal);
    const addr = String(address ?? '').trim();
    return await resolveAddress(addr, ctx);
  } catch (err) {
    throw normalizeResolveError(err);
  }
}

function normalizeLimit(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return DEFAULT_SEARCH_LIMIT;
  return Math.min(MAX_SEARCH_LIMIT, Math.max(1, Math.trunc(n)));
}

function searchText(item) {
  const parts = [];
  if (item.title) parts.push(String(item.title));
  if (item.author) parts.push(`作者:${item.author}`);
  if (item.platform) parts.push(`平台:${item.platform}`);
  if (item.publish_time) parts.push(`时间:${item.publish_time}`);
  if (item.summary) parts.push(String(item.summary));
  const text = parts.join(' | ').replace(/\s+/g, ' ').trim().slice(0, 600);
  return text || String(item.url);
}

export const engine = {
  id: 'gateway.search:yibeigen-blogdistiller-53192239',
  group: 'gateway.search',
  name: 'yibeigen-blogdistiller-53192239',
  displayName: '博萃缓存文章检索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: [
        'Java 集合',
        'Python 异步',
        'RAG 知识库'
      ]
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        throwIfAborted(options?.signal);
        const q = String(query ?? '').trim();
        if (!q) {
          throw new Error('查询词不能为空');
        }
        const limit = normalizeLimit(options?.recallLimit);
        const raw = await callJson(ctx, SRC_SEARCH_CACHED, { query: q, limit });
        if (!isRecord(raw)) {
          throw new Error('上游 search_cached_articles 返回结构异常');
        }
        const items = Array.isArray(raw.items) ? raw.items : [];
        const results = items
          .filter((item) => isRecord(item) && typeof item.url === 'string' && /^https?:\/\//i.test(item.url))
          .map((item) => ({
            ref: articleRef(item.url),
            text: searchText(item)
          }));
        throwIfAborted(options?.signal);
        return {
          ok: true,
          latencyMs: Date.now() - started,
          results
        };
      } catch (err) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: {
            kind: 'api',
            message: cleanErrorMessage(err)
          }
        };
      }
    }
  }
};
