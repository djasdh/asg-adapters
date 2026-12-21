const ADAPTER_ID = 'postfast-fbe443ab';
const PAGE_SIZE = 50;
const MAX_ITEM_PAGES = 200;

const UUID =
  '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}';

const RX = {
  answer: new RegExp(`^answer=(${UUID}):(${UUID})$`, 'i'),
  comment: new RegExp(`^comment=(${UUID}):(${UUID})$`, 'i'),
  conversation: new RegExp(`^conversation=(${UUID})$`, 'i'),
  post: new RegExp(`^post=(${UUID})$`, 'i'),
  postsPage: /^collection=posts:page:(\d+)$/,
  conversationsPage: /^collection=conversations:page:(\d+)$/,
  commentsPage: new RegExp(`^collection=comments:(${UUID}):page:(\\d+)$`, 'i'),
  answersPage: new RegExp(`^collection=answers:(${UUID}):page:(\\d+)$`, 'i'),
};

const AUTH_ERROR =
  /(unauthori[sz]ed|forbidden|invalid api key|missing api key|api[ _-]?key|oauth|not authenticated|\b401\b|\b403\b|insufficient scope)/i;

function raise(message, code) {
  const error = new Error(message);
  error.code = code;
  throw error;
}

function errorText(result) {
  const block = Array.isArray(result?.content)
    ? result.content.find((item) => item && item.type === 'text')
    : undefined;
  return block && typeof block.text === 'string' ? block.text : '';
}

function decode(result) {
  const structured = result?.structuredContent;
  if (structured !== undefined && structured !== null) return structured;
  const text = errorText(result);
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

async function callUpstream(ctx, tool, args, signal) {
  let result;
  try {
    result = await ctx.mcp.call(tool, args, { signal });
  } catch (error) {
    if (error?.code) throw error;
    const message = error?.message || String(error);
    raise(
      `调用上游 ${tool} 失败：${message}`,
      AUTH_ERROR.test(message) ? 'OBJECT_AUTH_REQUIRED' : 'OBJECT_UPSTREAM_ERROR',
    );
  }
  if (result?.isError) {
    const message = errorText(result) || `${tool} 返回错误`;
    raise(
      `上游 ${tool} 失败：${message}`,
      AUTH_ERROR.test(message) ? 'OBJECT_AUTH_REQUIRED' : 'OBJECT_UPSTREAM_ERROR',
    );
  }
  return decode(result);
}

function rowsOf(payload, tool) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') {
    raise(`上游 ${tool} 返回了无法解析的数据`, 'OBJECT_UPSTREAM_ERROR');
  }
  for (const key of ['data', 'items', 'results', 'posts', 'conversations']) {
    if (Array.isArray(payload[key])) return payload[key];
  }
  return [];
}

function validRow(row) {
  return Boolean(
    row && typeof row === 'object' && typeof row.id === 'string' && row.id.length > 0,
  );
}

function hasNextPage(payload, rows, page) {
  const source = payload && typeof payload === 'object' ? payload : {};
  const info = source.pageInfo ?? source.pagination ?? {};
  const explicit = info.hasNextPage ?? source.hasNextPage;
  if (typeof explicit === 'boolean') return explicit;
  const total = info.totalCount ?? source.totalCount ?? source.total;
  if (typeof total === 'number') return (page + 1) * PAGE_SIZE < total;
  return rows.length === PAGE_SIZE;
}

function pageNumber(raw) {
  const page = Number(raw);
  if (!Number.isSafeInteger(page) || page < 0) {
    raise('地址中的页码无效', 'OBJECT_INVALID_REF');
  }
  return page;
}

function clip(value, max = 160) {
  if (typeof value !== 'string') return '';
  const text = value.replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function firstText(...values) {
  for (const value of values) {
    const text = clip(value);
    if (text) return text;
  }
  return '';
}

function postText(row) {
  const content = firstText(row.content, row.title);
  const meta = [row.platform, row.status]
    .filter((value) => typeof value === 'string' && value)
    .join(' · ');
  return clip([content, meta].filter(Boolean).join(' · '));
}

function conversationText(row) {
  const preview =
    row.postPreview && typeof row.postPreview === 'object' ? row.postPreview : {};
  return firstText(preview.caption, preview.content, row.title, row.id);
}

function itemText(row) {
  return firstText(row.text, row.content, row.body, row.authorName, row.id);
}

function makeRef(type, value) {
  return `${ADAPTER_ID}@${type}=${value}`;
}

function record(ref, text) {
  return text ? { ref, text } : { ref };
}

function pageValue(source, conversationId, page) {
  return conversationId
    ? `${source}:${conversationId}:page:${page}`
    : `${source}:page:${page}`;
}

function pagerLinks(source, conversationId, page, more) {
  const links = {};
  if (page > 0) {
    links.prev = {
      ref: makeRef('collection', pageValue(source, conversationId, page - 1)),
      text: '上一页',
    };
  }
  if (more) {
    links.next = {
      ref: makeRef('collection', pageValue(source, conversationId, page + 1)),
      text: '下一页',
    };
  }
  return links;
}

function withLinks(result, links) {
  if (Object.keys(links).length) result.links = links;
  return result;
}

async function resolvePost(match, ctx, signal) {
  const postId = match[1].toLowerCase();
  const payload = await callUpstream(
    ctx,
    'list_posts',
    { ids: [postId], page: 0, limit: 1 },
    signal,
  );
  const rows = rowsOf(payload, 'list_posts');
  const row = rows.find(
    (candidate) =>
      validRow(candidate) && candidate.id.toLowerCase() === postId,
  );
  if (!row) raise('未找到指定帖文', 'OBJECT_NOT_FOUND');
  return { type: 'post', data: row };
}

async function resolvePostsPage(match, ctx, signal) {
  const page = pageNumber(match[1]);
  const payload = await callUpstream(
    ctx,
    'list_posts',
    { page, limit: PAGE_SIZE },
    signal,
  );
  const allRows = rowsOf(payload, 'list_posts');
  const items = allRows
    .filter(validRow)
    .map((row) => record(makeRef('post', row.id), postText(row)));
  const links = pagerLinks(
    'posts',
    null,
    page,
    hasNextPage(payload, allRows, page),
  );
  return withLinks({ type: 'collection', data: { items } }, links);
}

function conversationOf(payload) {
  if (validRow(payload)) return payload;
  if (!payload || typeof payload !== 'object') return null;
  const wrapped = payload.data ?? payload.conversation;
  if (Array.isArray(wrapped)) return wrapped.find(validRow) ?? null;
  return validRow(wrapped) ? wrapped : null;
}

async function resolveConversation(match, ctx, signal) {
  const conversationId = match[1].toLowerCase();
  const payload = await callUpstream(
    ctx,
    'get_inbox_conversation',
    { id: conversationId },
    signal,
  );
  const row = conversationOf(payload);
  if (!row) raise('未找到指定评论会话', 'OBJECT_NOT_FOUND');
  const links = {
    comments: {
      ref: makeRef('collection', pageValue('comments', conversationId, 0)),
      text: '查看该会话的评论',
    },
    answers: {
      ref: makeRef('collection', pageValue('answers', conversationId, 0)),
      text: '查看该会话的回复',
    },
  };
  return withLinks({ type: 'conversation', data: row }, links);
}

async function resolveConversationsPage(match, ctx, signal) {
  const page = pageNumber(match[1]);
  const payload = await callUpstream(
    ctx,
    'list_inbox_conversations',
    { page, limit: PAGE_SIZE },
    signal,
  );
  const allRows = rowsOf(payload, 'list_inbox_conversations');
  const items = allRows
    .filter(validRow)
    .map((row) =>
      record(makeRef('conversation', row.id), conversationText(row)),
    );
  const links = pagerLinks(
    'conversations',
    null,
    page,
    hasNextPage(payload, allRows, page),
  );
  return withLinks({ type: 'collection', data: { items } }, links);
}

function hasDirection(row, direction) {
  return (
    validRow(row) &&
    typeof row.direction === 'string' &&
    row.direction.toUpperCase() === direction
  );
}

async function findItem(ctx, conversationId, itemId, signal) {
  for (let page = 0; page < MAX_ITEM_PAGES; page += 1) {
    const payload = await callUpstream(
      ctx,
      'list_inbox_items',
      { conversationId, page, limit: PAGE_SIZE, order: 'ASC' },
      signal,
    );
    const rows = rowsOf(payload, 'list_inbox_items');
    const row = rows.find(
      (candidate) =>
        validRow(candidate) && candidate.id.toLowerCase() === itemId,
    );
    if (row) return row;
    if (!rows.length || !hasNextPage(payload, rows, page)) break;
  }
  return null;
}

async function resolveItem(match, ctx, signal, direction, type) {
  const conversationId = match[1].toLowerCase();
  const itemId = match[2].toLowerCase();
  const row = await findItem(ctx, conversationId, itemId, signal);
  if (!hasDirection(row, direction)) {
    raise(`未找到指定${type === 'comment' ? '评论' : '回复'}`, 'OBJECT_NOT_FOUND');
  }
  const links = {
    conversation: {
      ref: makeRef('conversation', conversationId),
      text: '所属评论会话',
    },
  };
  return withLinks({ type, data: row }, links);
}

async function resolveItemsPage(match, ctx, signal, direction, source, itemType) {
  const conversationId = match[1].toLowerCase();
  const page = pageNumber(match[2]);
  const payload = await callUpstream(
    ctx,
    'list_inbox_items',
    { conversationId, page, limit: PAGE_SIZE, order: 'ASC' },
    signal,
  );
  const allRows = rowsOf(payload, 'list_inbox_items');
  const items = allRows
    .filter((row) => hasDirection(row, direction))
    .map((row) =>
      record(
        makeRef(itemType, `${conversationId}:${row.id}`),
        itemText(row),
      ),
    );
  const links = pagerLinks(
    source,
    conversationId,
    page,
    hasNextPage(payload, allRows, page),
  );
  return withLinks({ type: 'collection', data: { items } }, links);
}

const ROUTES = [
  {
    re: RX.answer,
    run: (match, ctx, signal) =>
      resolveItem(match, ctx, signal, 'OUTBOUND', 'answer'),
  },
  {
    re: RX.comment,
    run: (match, ctx, signal) =>
      resolveItem(match, ctx, signal, 'INBOUND', 'comment'),
  },
  { re: RX.conversation, run: resolveConversation },
  { re: RX.post, run: resolvePost },
  { re: RX.postsPage, run: resolvePostsPage },
  { re: RX.conversationsPage, run: resolveConversationsPage },
  {
    re: RX.commentsPage,
    run: (match, ctx, signal) =>
      resolveItemsPage(match, ctx, signal, 'INBOUND', 'comments', 'comment'),
  },
  {
    re: RX.answersPage,
    run: (match, ctx, signal) =>
      resolveItemsPage(match, ctx, signal, 'OUTBOUND', 'answers', 'answer'),
  },
];

export async function resolve(address, options, ctx) {
  const route =
    typeof address === 'string'
      ? ROUTES.find((candidate) => candidate.re.test(address))
      : undefined;
  if (!route) raise('未知的 PostFast 对象地址', 'OBJECT_INVALID_REF');
  const match = route.re.exec(address);
  return route.run(match, ctx, options?.signal);
}
