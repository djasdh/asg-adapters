const ADAPTER_ID = 'postforge-publisher-c49bcbf0';

const SOURCES = {
  articlesList: 'postforge_publisher_c49bcbf0_articles_list',
  articlesGet: 'postforge_publisher_c49bcbf0_articles_get',
  articlesRevisions: 'postforge_publisher_c49bcbf0_articles_revisions',
  articlesTaxonomy: 'postforge_publisher_c49bcbf0_articles_taxonomy',
};

const MAX_OFFSET = 100000;
const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 25;
const UUID_RE = '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}';
const ARTICLE_RE = new RegExp(`^article=(${UUID_RE})$`);
const ARTICLES_RE = /^articles=(\d+)(?::(\d+))?$/;
const REVISIONS_RE = new RegExp(`^revisions=(${UUID_RE}):(\\d+)(?::(\\d+))?$`);
const TAXONOMY_RE = /^taxonomy=(category|tag):(\d+)(?::(\d+))?(?::([^:]*))?$/;

function invalid(message) {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function upstreamError(message) {
  return Object.assign(new Error(message), { code: 'OBJECT_UPSTREAM_ERROR' });
}

function notFound(message) {
  return Object.assign(new Error(message), { code: 'OBJECT_NOT_FOUND' });
}

function within(value, min, max) {
  return Number.isInteger(value) && value >= min && value <= max;
}

function pageParams(offsetText, limitText) {
  const offset = Number(offsetText);
  const limit = limitText === undefined ? DEFAULT_LIMIT : Number(limitText);
  if (!within(offset, 0, MAX_OFFSET)) {
    throw invalid('offset 超出上游允许范围 0..100000');
  }
  if (!within(limit, 1, MAX_LIMIT)) {
    throw invalid('limit 必须在上游允许范围 1..25 之间');
  }
  return { offset, limit };
}

function asText(value) {
  return typeof value === 'string' ? value : '';
}

function rowToRef(row) {
  if (!row || typeof row.postId !== 'string') {
    throw upstreamError('上游文章记录缺少 postId');
  }
  const state = asText(row.state) || asText(row.status);
  const suffix = state ? ` [${state}]` : '';
  return {
    ref: `${ADAPTER_ID}@article=${row.postId}`,
    text: `${asText(row.title)}${suffix}`,
  };
}

function pageLinks(addressFor, offset, limit, count) {
  const links = {};
  if (offset > 0) {
    const previous = Math.max(0, offset - limit);
    links.prev = { ref: `${ADAPTER_ID}@${addressFor(previous, limit)}` };
  }
  if (count === limit && offset + limit <= MAX_OFFSET) {
    links.next = { ref: `${ADAPTER_ID}@${addressFor(offset + limit, limit)}` };
  }
  return links;
}

function taxonomyAddress(kind, offset, limit, query) {
  const base = `taxonomy=${kind}:${offset}:${limit}`;
  if (!query) return base;
  return `${base}:${encodeURIComponent(query)}`;
}

function decodeQuery(raw) {
  if (!raw) return '';
  try {
    return decodeURIComponent(raw);
  } catch {
    throw invalid('taxonomy 查询参数编码无效');
  }
}

function textContent(result) {
  if (!Array.isArray(result.content)) return '';
  const parts = [];
  for (const item of result.content) {
    if (item && item.type === 'text' && typeof item.text === 'string') {
      parts.push(item.text);
    }
  }
  return parts.join('\n');
}

function parseText(text) {
  if (!text) throw upstreamError('上游响应为空');
  try {
    return JSON.parse(text);
  } catch {
    throw upstreamError('上游响应不是合法 JSON');
  }
}

function resultPayload(result, errorCode) {
  if (!result || typeof result !== 'object') {
    throw upstreamError('上游未返回结果');
  }
  if (result.isError) {
    throw Object.assign(new Error(textContent(result) || '上游工具返回错误'), {
      code: errorCode,
    });
  }
  if (result.structuredContent !== undefined) return result.structuredContent;
  return parseText(textContent(result));
}

function errorMessage(error) {
  if (error && typeof error.message === 'string' && error.message) {
    return error.message;
  }
  return String(error);
}

function translateCallError(error) {
  const message = errorMessage(error);
  if (/unauthor|forbidden|api.?key|bearer|token|401|403/i.test(message)) {
    return Object.assign(new Error(`需要有效的 PostForge API 密钥：${message}`), {
      code: 'OBJECT_AUTH_REQUIRED',
    });
  }
  return Object.assign(new Error(`上游调用失败：${message}`), {
    code: 'OBJECT_UPSTREAM_ERROR',
  });
}

async function callTool(ctx, source, args, errorCode = 'OBJECT_UPSTREAM_ERROR') {
  let result;
  try {
    result = await ctx.mcp.call(source, args);
  } catch (error) {
    throw translateCallError(error);
  }
  return resultPayload(result, errorCode);
}

async function resolveArticle(address, ctx) {
  const match = ARTICLE_RE.exec(address);
  if (!match) throw invalid('article 地址需要合法 UUID');
  const postId = match[1];
  const data = await callTool(ctx, SOURCES.articlesGet, { postId }, 'OBJECT_NOT_FOUND');
  if (!data || typeof data !== 'object' || data.postId !== postId) {
    throw notFound('未找到该密钥可读的文章');
  }
  return {
    type: 'article',
    data,
    links: {
      revisions: {
        ref: `${ADAPTER_ID}@revisions=${postId}:0:${DEFAULT_LIMIT}`,
        text: '该文章的已保存修订',
      },
    },
  };
}

async function resolveArticles(address, ctx) {
  const match = ARTICLES_RE.exec(address);
  if (!match) throw invalid('articles 地址格式为 articles=<offset>[:<limit>]');
  const { offset, limit } = pageParams(match[1], match[2]);
  const rows = await callTool(ctx, SOURCES.articlesList, { limit, offset });
  if (!Array.isArray(rows)) {
    throw upstreamError('上游 articles_list 未返回数组');
  }
  const items = rows.map(rowToRef);
  const links = pageLinks(
    (nextOffset, nextLimit) => `articles=${nextOffset}:${nextLimit}`,
    offset,
    limit,
    rows.length
  );
  return { type: 'collection', data: { items }, links };
}

async function resolveRevisions(address, ctx) {
  const match = REVISIONS_RE.exec(address);
  if (!match) {
    throw invalid('revisions 地址格式为 revisions=<article-uuid>:<offset>[:<limit>]');
  }
  const postId = match[1];
  const { offset, limit } = pageParams(match[2], match[3]);
  const rows = await callTool(
    ctx,
    SOURCES.articlesRevisions,
    { postId, limit, offset },
    'OBJECT_NOT_FOUND'
  );
  if (!Array.isArray(rows)) {
    throw upstreamError('上游 articles_revisions 未返回数组');
  }
  const links = pageLinks(
    (nextOffset, nextLimit) => `revisions=${postId}:${nextOffset}:${nextLimit}`,
    offset,
    limit,
    rows.length
  );
  return { type: 'revisions', data: { postId, revisions: rows }, links };
}

async function resolveTaxonomy(address, ctx) {
  const match = TAXONOMY_RE.exec(address);
  if (!match) {
    throw invalid(
      'taxonomy 地址格式为 taxonomy=<category|tag>:<offset>[:<limit>][:<encoded-query>]'
    );
  }
  const kind = match[1];
  const { offset, limit } = pageParams(match[2], match[3]);
  const query = decodeQuery(match[4]);
  const rows = await callTool(ctx, SOURCES.articlesTaxonomy, {
    kind,
    query,
    limit,
    offset,
  });
  if (!Array.isArray(rows)) {
    throw upstreamError('上游 articles_taxonomy 未返回数组');
  }
  const links = pageLinks(
    (nextOffset, nextLimit) => taxonomyAddress(kind, nextOffset, nextLimit, query),
    offset,
    limit,
    rows.length
  );
  return { type: 'taxonomy', data: { kind, query, terms: rows }, links };
}

export async function resolve(address, _meta, ctx) {
  if (address.startsWith('article=')) return resolveArticle(address, ctx);
  if (address.startsWith('articles=')) return resolveArticles(address, ctx);
  if (address.startsWith('revisions=')) return resolveRevisions(address, ctx);
  if (address.startsWith('taxonomy=')) return resolveTaxonomy(address, ctx);
  throw invalid('未知的 PostForge 地址');
}
