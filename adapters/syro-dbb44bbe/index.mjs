const ID_PATTERN = '[A-Za-z0-9_-]{1,128}';

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function pickText(content) {
  if (!Array.isArray(content)) return '';
  return content
    .filter((block) => block && block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('\n')
    .trim();
}

function upstreamError(result) {
  const detail = pickText(result.content) || 'Syro 上游读取失败';
  const probe = `${detail} ${JSON.stringify(result.structuredContent || {})}`.toLowerCase();
  if (/scope_not_granted|unauthor|forbidden|api.?key|invalid.?token|401|403/.test(probe)) {
    return fail('OBJECT_AUTH_REQUIRED', detail);
  }
  if (/not.?found|404/.test(probe)) {
    return fail('OBJECT_NOT_FOUND', detail);
  }
  return fail('UPSTREAM_ERROR', detail);
}

function extract(result) {
  if (!result) throw fail('UPSTREAM_ERROR', 'Syro 上游未返回结果');
  if (result.isError) throw upstreamError(result);
  const structured = result.structuredContent;
  if (structured && typeof structured === 'object' && !Array.isArray(structured)) return structured;
  const text = pickText(result.content);
  if (!text) throw fail('UPSTREAM_ERROR', 'Syro 上游返回空内容');
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === 'object') return parsed;
  } catch (_) {}
  throw fail('UPSTREAM_ERROR', 'Syro 上游返回了无法解析为对象的内容');
}

function unwrap(data, key) {
  const nested = data[key];
  if (nested && typeof nested === 'object' && !Array.isArray(nested)) return nested;
  const inner = data.data;
  if (inner && typeof inner === 'object' && !Array.isArray(inner)) return inner;
  return data;
}

function toUpstreamId(id) {
  return /^\d+$/.test(id) ? Number(id) : id;
}

async function readObject(ctx, tool, args) {
  const result = await ctx.mcp.call(tool, args);
  return extract(result);
}

export async function resolve(address, { signal, version }, ctx) {
  if (typeof address !== 'string') throw fail('OBJECT_INVALID_REF', '未知地址');
  const match = /^(product|review|workspace)=([A-Za-z0-9_-]{1,128})$/.exec(address);
  if (!match) throw fail('OBJECT_INVALID_REF', '未知地址');
  const [, type, id] = match;

  if (type === 'product') {
    const data = await readObject(ctx, 'get_product', { id: toUpstreamId(id) });
    return { type: 'product', data: unwrap(data, 'product') };
  }
  if (type === 'review') {
    const data = await readObject(ctx, 'get_review', { id: toUpstreamId(id) });
    return { type: 'review', data: unwrap(data, 'review') };
  }
  if (id !== 'current') throw fail('OBJECT_INVALID_REF', '工作区地址仅支持 current');
  const data = await readObject(ctx, 'get_workspace', {});
  return { type: 'workspace', data: unwrap(data, 'workspace') };
}
