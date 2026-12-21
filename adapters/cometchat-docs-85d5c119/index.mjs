const ADAPTER_ID = 'cometchat-docs-85d5c119';
const DOCS_BASE_URL = 'https://www.cometchat.com';
const MAX_SEARCH_LIMIT = 25;
const DEFAULT_SEARCH_LIMIT = 10;

function codedError(message, code) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function oneLine(value, maxLength = 1200) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  return text.length > maxLength ? `${text.slice(0, maxLength - 1)}…` : text;
}

function textFromContent(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  return content
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
}

function parseJsonText(text) {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

async function callTool(ctx, name, args, label, errorCode = 'UPSTREAM_ERROR') {
  let result;
  try {
    result = await ctx.mcp.call(name, args);
  } catch (error) {
    throw codedError(`${label}调用失败：${oneLine(error?.message ?? error, 500)}`, 'UPSTREAM_ERROR');
  }
  if (result?.isError) {
    const reason = textFromContent(result) || '上游返回错误';
    throw codedError(`${label}失败：${oneLine(reason, 500)}`, errorCode);
  }
  if (result?.structuredContent && typeof result.structuredContent === 'object') {
    return result.structuredContent;
  }
  const parsed = parseJsonText(textFromContent(result));
  if (parsed && typeof parsed === 'object') return parsed;
  throw codedError(`${label}未返回结构化结果`, 'UPSTREAM_ERROR');
}

function documentTarget(value) {
  if (/^\/[^\s]*$/.test(value)) return value;
  try {
    const url = new URL(value);
    if ((url.protocol === 'http:' || url.protocol === 'https:') && !/\s/.test(value)) return value;
  } catch {
    // 落入统一错误
  }
  throw codedError('文档地址必须是 http(s) URL 或以 / 开头的站内路径', 'OBJECT_INVALID_REF');
}

export async function resolve(address, { signal }, ctx) {
  const match = /^document=(\S+)$/.exec(address);
  if (!match) {
    throw codedError('未知地址，应为 document=<文档 URL 或站内路径>', 'OBJECT_INVALID_REF');
  }
  if (signal?.aborted) throw codedError('请求已取消', 'REQUEST_ABORTED');
  const target = documentTarget(match[1]);
  const data = await callTool(
    ctx,
    'cometchat_docs_fetch_page',
    { url: target },
    '读取 CometChat 文档',
    'OBJECT_NOT_FOUND',
  );
  return { type: 'document', data };
}

function searchLimit(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return DEFAULT_SEARCH_LIMIT;
  return Math.min(MAX_SEARCH_LIMIT, Math.max(1, Math.floor(number)));
}

function searchItems(data) {
  if (Array.isArray(data?.results)) return data.results;
  if (Array.isArray(data?.items)) return data.items;
  throw codedError('文档搜索响应缺少 results 数组', 'UPSTREAM_ERROR');
}

function resultUrl(item) {
  const raw = typeof item?.url === 'string'
    ? item.url
    : typeof item?.pageUrl === 'string'
      ? item.pageUrl
      : '';
  if (!raw) return null;
  try {
    const url = new URL(raw, DOCS_BASE_URL);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    url.hash = '';
    return url.href;
  } catch {
    return null;
  }
}

function resultText(item) {
  if (typeof item === 'string') return oneLine(item);
  const fields = [item?.title, item?.snippet, item?.excerpt, item?.description];
  return oneLine(fields.filter((value) => typeof value === 'string' && value.trim()).join(' — '));
}

function toSearchResult(item) {
  const url = resultUrl(item);
  const text = resultText(item);
  if (!url || !text) return null;
  return {
    ref: `${ADAPTER_ID}@document=${url}`,
    text,
  };
}

function searchFailure(startedAt, message) {
  return {
    ok: false,
    latencyMs: Date.now() - startedAt,
    error: { kind: 'api', message: oneLine(message, 500) },
  };
}

export const engine = {
  id: 'gateway.search:cometchat-docs-85d5c119',
  group: 'gateway.search',
  name: 'cometchat-docs-85d5c119',
  displayName: 'CometChat 文档搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: [
        '安装 React UI Kit',
        '多租户聊天 Next.js 工作区隔离',
        '发送消息的速率限制和错误码',
      ],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const startedAt = Date.now();
      try {
        const text = oneLine(query, 500);
        if (!text) return searchFailure(startedAt, '搜索词不能为空');
        if (options?.signal?.aborted) return searchFailure(startedAt, '搜索已取消');
        const limit = searchLimit(options?.recallLimit);
        const data = await callTool(
          ctx,
          'cometchat_docs_search',
          { query: text, limit },
          '搜索 CometChat 文档',
        );
        if (options?.signal?.aborted) return searchFailure(startedAt, '搜索已取消');
        const results = searchItems(data).map(toSearchResult).filter(Boolean);
        return { ok: true, latencyMs: Date.now() - startedAt, results };
      } catch (error) {
        return searchFailure(startedAt, error?.message ?? String(error));
      }
    },
  },
};
