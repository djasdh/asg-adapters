const ADAPTER_ID = 'papergarden-99ae4d8f';
const SOURCE_GET_BOOK = 'papergarden_99ae4d8f_get_book';
const SOURCE_VIEW_BOOK = 'papergarden_99ae4d8f_view_book';
const ADDRESS_PATTERN = /^book=(view:)?([A-Za-z0-9_-]+)$/;
const SHARE_PATTERN = /\/b\/([A-Za-z0-9_-]+)/;
const BOOK_FIELDS = [
  'version',
  'title',
  'surfaces',
  'assets',
  'printReady',
  'printIssues',
  'viewUrl',
  'view_url'
];

function fail(message, code) {
  return Object.assign(new Error(message), { code });
}

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseAddress(address) {
  const match = typeof address === 'string' ? ADDRESS_PATTERN.exec(address) : null;
  if (!match) {
    throw fail('未知地址，应为 book=<bookId> 或 book=view:<shareToken>', 'OBJECT_INVALID_REF');
  }
  return { mode: match[1] ? 'view' : 'edit', value: match[2] };
}

function firstText(result) {
  const content = result?.content;
  if (!Array.isArray(content)) return null;
  const part = content.find((item) => item && item.type === 'text' && typeof item.text === 'string');
  return part ? part.text : null;
}

function upstreamMessage(result) {
  const text = firstText(result);
  if (text) return text;
  const message = result?.structuredContent?.message;
  return typeof message === 'string' ? message : '上游工具返回错误';
}

function classifyFailure(message) {
  if (/401|403|unauthori[sz]ed|forbidden|oauth|not authenticated|sign[ -]?in|login|token/i.test(message)) {
    return 'OBJECT_AUTH_REQUIRED';
  }
  if (/404|not found|unknown book|no such|does not exist/i.test(message)) {
    return 'OBJECT_NOT_FOUND';
  }
  return 'OBJECT_UPSTREAM_ERROR';
}

function mapFailure(message) {
  return fail(message, classifyFailure(message));
}

async function invoke(ctx, source, args, signal) {
  let result;
  try {
    result = await ctx.mcp.call(source, args, signal ? { signal } : undefined);
  } catch (err) {
    if (signal?.aborted) throw err;
    throw mapFailure(err?.message ?? String(err));
  }
  if (result?.isError) throw mapFailure(upstreamMessage(result));
  return result;
}

function parsePayload(result) {
  if (isPlainObject(result?.structuredContent)) return result.structuredContent;
  const text = firstText(result);
  if (!text) throw fail('上游未返回可解析的图书数据', 'OBJECT_INVALID_RESPONSE');
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw fail('上游返回的图书数据不是有效 JSON', 'OBJECT_INVALID_RESPONSE');
  }
  if (!isPlainObject(data)) throw fail('上游返回的图书数据不是对象', 'OBJECT_INVALID_RESPONSE');
  return data;
}

function buildViewLink(data) {
  const rawUrl = typeof data.viewUrl === 'string'
    ? data.viewUrl
    : typeof data.view_url === 'string' ? data.view_url : '';
  const match = SHARE_PATTERN.exec(rawUrl);
  if (!match) return null;
  const link = { ref: `${ADAPTER_ID}@book=view:${match[1]}`, text: '只读分享视图' };
  if (typeof data.version === 'string' || typeof data.version === 'number') {
    link.version = String(data.version);
  }
  return link;
}

export async function resolve(address, context, ctx) {
  const signal = context?.signal;
  const { mode, value } = parseAddress(address);
  const source = mode === 'view' ? SOURCE_VIEW_BOOK : SOURCE_GET_BOOK;
  const args = mode === 'view' ? { shareToken: value } : { bookId: value };
  const result = await invoke(ctx, source, args, signal);
  const data = parsePayload(result);
  if (!BOOK_FIELDS.some((field) => field in data)) {
    throw fail('上游返回的数据不包含绘本字段', 'OBJECT_INVALID_RESPONSE');
  }
  if (mode === 'view') return { type: 'book', data };
  const view = buildViewLink(data);
  return view ? { type: 'book', data, links: { view } } : { type: 'book', data };
}
