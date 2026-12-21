const REF = 'uier-6761a5b0';
const enc = encodeURIComponent;

const invalidRef = (message = '未知地址') => Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
const notFound = (message = '未找到对象') => Object.assign(new Error(message), { code: 'OBJECT_NOT_FOUND' });
const upstreamError = (message = '上游读取失败') => Object.assign(new Error(message), { code: 'OBJECT_UPSTREAM_ERROR' });

function hasValue(value) {
  return value !== undefined && value !== null && value !== '';
}

function decodePart(part) {
  try {
    return decodeURIComponent(part);
  } catch {
    throw invalidRef();
  }
}

function splitIds(value, count) {
  const parts = String(value).split('/');
  if (parts.length !== count || parts.some(part => part.length === 0)) throw invalidRef();
  return parts.map(decodePart);
}

function splitQuery(value) {
  const index = value.indexOf('?');
  if (index < 0) return { idPart: value, params: new URLSearchParams() };
  return { idPart: value.slice(0, index), params: new URLSearchParams(value.slice(index + 1)) };
}

function textJson(result) {
  const content = Array.isArray(result.content) ? result.content : [];
  const text = content.find(entry => entry && entry.type === 'text')?.text;
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    return { message: String(text).slice(0, 300) };
  }
}

function authLike(value) {
  return /auth|unauthor|sign.?in|token|credential|forbidden|401|403/i.test(value);
}

function toUpstreamError(data) {
  const code = String(data?.error ?? data?.code ?? '');
  const message = String(data?.message ?? code ?? '上游读取失败');
  if (authLike(`${code} ${message}`)) return Object.assign(new Error(message), { code: 'OBJECT_AUTH_REQUIRED' });
  if (/not.?found|404/i.test(`${code} ${message}`)) return Object.assign(new Error(message), { code: 'OBJECT_NOT_FOUND' });
  return upstreamError(message);
}

function structured(result) {
  if (!result) throw upstreamError('上游无响应');
  const data = result.structuredContent ?? textJson(result);
  if (result.isError) throw toUpstreamError(data);
  return data;
}

async function callUpstream(ctx, tool, args) {
  let result;
  try {
    result = await ctx.mcp.call(tool, args);
  } catch (error) {
    throw upstreamError(error?.message ?? '上游调用失败');
  }
  return structured(result);
}

function pageOf(data, keys) {
  for (const key of keys) {
    if (Array.isArray(data?.[key])) return { items: data[key], nextCursor: data.nextCursor ?? null };
  }
  throw upstreamError('上游响应缺少列表');
}

async function readPage(ctx, tool, args) {
  const data = await callUpstream(ctx, tool, args);
  const keys = tool === 'list_proof_threads' ? ['items', 'threads'] : ['items', 'assets', 'files'];
  return pageOf(data, keys);
}

function withCursor(args, cursor) {
  if (!hasValue(cursor)) return args;
  return { ...args, cursor };
}

function fileIdOf(item) {
  return item?.id ?? item?.assetId ?? item?.proofAssetId ?? item?.asset?.id ?? null;
}

function threadIdOf(item) {
  return item?.id ?? item?.threadId ?? item?.commentId ?? item?.feedbackId ?? null;
}

function fileLabelOf(item, id) {
  return item?.name ?? item?.title ?? item?.fileName ?? String(id);
}

function threadLabelOf(item, id) {
  return item?.title ?? item?.summary ?? item?.body ?? item?.text ?? String(id);
}

function fileRef(projectId, assetId) {
  return `${REF}@file=${enc(projectId)}/${enc(assetId)}`;
}

function filesRef(projectId, cursor) {
  const base = `${REF}@files=${enc(projectId)}`;
  return hasValue(cursor) ? `${base}?cursor=${enc(cursor)}` : base;
}

function threadRef(projectId, assetId, threadId) {
  return `${REF}@thread=${enc(projectId)}/${enc(assetId)}/${enc(threadId)}`;
}

function threadsRef(projectId, assetId, cursor) {
  const base = `${REF}@threads=${enc(projectId)}/${enc(assetId)}`;
  return hasValue(cursor) ? `${base}?cursor=${enc(cursor)}` : base;
}

async function findInPages(fetchPage, idOf, target, missingMessage) {
  let cursor;
  const wanted = String(target);
  for (let pageNumber = 0; pageNumber < 100; pageNumber += 1) {
    const page = await fetchPage(cursor);
    const found = page.items.find(item => String(idOf(item)) === wanted);
    if (found) return found;
    if (!hasValue(page.nextCursor) || page.nextCursor === cursor) break;
    cursor = page.nextCursor;
  }
  throw notFound(missingMessage);
}

function findFile(ctx, projectId, assetId) {
  return findInPages(
    cursor => readPage(ctx, 'list_proof_files', withCursor({ projectId }, cursor)),
    fileIdOf,
    assetId,
    '未找到该文件'
  );
}

function findThread(ctx, projectId, assetId, threadId) {
  return findInPages(
    cursor => readPage(ctx, 'list_proof_threads', withCursor({ projectId, assetId, archive: 'all' }, cursor)),
    threadIdOf,
    threadId,
    '未找到该线程'
  );
}

async function resolveFile(value, ctx) {
  const [projectId, assetId] = splitIds(value, 2);
  const item = await findFile(ctx, projectId, assetId);
  return {
    type: 'file',
    data: item,
    links: {
      threads: { ref: threadsRef(projectId, assetId), text: '该文件的反馈线程' }
    }
  };
}

async function resolveFiles(value, ctx) {
  const { idPart, params } = splitQuery(value);
  const projectId = decodePart(idPart);
  const cursor = params.get('cursor') ?? undefined;
  const page = await readPage(ctx, 'list_proof_files', withCursor({ projectId }, cursor));
  const items = page.items.map(item => {
    const id = fileIdOf(item);
    if (!hasValue(id)) throw upstreamError('文件条目缺少标识');
    return { ref: fileRef(projectId, id), text: fileLabelOf(item, id) };
  });
  const links = {};
  if (hasValue(page.nextCursor)) {
    links.next = { ref: filesRef(projectId, page.nextCursor), text: '下一页文件' };
  }
  return { type: 'files', data: { items, nextCursor: page.nextCursor }, links };
}

async function resolveThread(value, ctx) {
  const [projectId, assetId, threadId] = splitIds(value, 3);
  const item = await findThread(ctx, projectId, assetId, threadId);
  return {
    type: 'thread',
    data: item,
    links: {
      file: { ref: fileRef(projectId, assetId), text: '所属文件' },
      threads: { ref: threadsRef(projectId, assetId), text: '该文件的线程列表' }
    }
  };
}

async function resolveThreads(value, ctx) {
  const { idPart, params } = splitQuery(value);
  const [projectId, assetId] = splitIds(idPart, 2);
  const cursor = params.get('cursor') ?? undefined;
  const page = await readPage(ctx, 'list_proof_threads', withCursor({ projectId, assetId }, cursor));
  const items = page.items.map(item => {
    const id = threadIdOf(item);
    if (!hasValue(id)) throw upstreamError('线程条目缺少标识');
    return { ref: threadRef(projectId, assetId, id), text: threadLabelOf(item, id) };
  });
  const links = {
    file: { ref: fileRef(projectId, assetId), text: '所属文件' }
  };
  if (hasValue(page.nextCursor)) {
    links.next = { ref: threadsRef(projectId, assetId, page.nextCursor), text: '下一页线程' };
  }
  return { type: 'threads', data: { items, nextCursor: page.nextCursor }, links };
}

const HANDLERS = {
  file: resolveFile,
  files: resolveFiles,
  thread: resolveThread,
  threads: resolveThreads
};

export async function resolve(address, _params, ctx) {
  const text = String(address);
  const index = text.indexOf('=');
  if (index <= 0) throw invalidRef();
  const handler = HANDLERS[text.slice(0, index)];
  if (typeof handler !== 'function') throw invalidRef();
  return handler(text.slice(index + 1), ctx);
}
