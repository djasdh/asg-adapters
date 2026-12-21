const enc = encodeURIComponent;

function decodePart(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    throw Object.assign(new Error('地址编码无效'), { code: 'OBJECT_INVALID_REF' });
  }
}

function parseAddress(address) {
  let match = /^file=(.+)$/.exec(address);
  if (match) return { type: 'file', path: decodePart(match[1]) };
  match = /^document=(.+)#([^#]+)$/.exec(address);
  if (match) {
    return {
      type: 'document',
      path: decodePart(match[1]),
      anchor: decodePart(match[2])
    };
  }
  throw Object.assign(new Error('未知的 GEML 对象地址'), { code: 'OBJECT_INVALID_REF' });
}

function errorText(result) {
  if (!result || !Array.isArray(result.content)) return '';
  return result.content
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n');
}

function upstreamError(result) {
  const message = errorText(result) || '上游工具调用失败';
  if (/not found|no such|unknown (file|section|address)|missing/i.test(message)) {
    return Object.assign(new Error(message), { code: 'OBJECT_NOT_FOUND' });
  }
  if (/auth|unauthor|forbidden|401|403/i.test(message)) {
    return Object.assign(new Error(message), { code: 'OBJECT_AUTH_REQUIRED' });
  }
  return new Error(message);
}

async function callTool(ctx, name, args) {
  const result = await ctx.mcp.call(name, args);
  if (result && result.isError) throw upstreamError(result);
  if (result && result.structuredContent !== undefined) return result.structuredContent;
  const text = errorText(result);
  if (!text) throw new Error('上游未返回可读取内容');
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function documentRef(path, anchor) {
  return `geml@document=${enc(path)}#${enc(anchor.replace(/^#/, ''))}`;
}

async function resolveDocument(path, anchor, ctx) {
  const address = `#${anchor}`;
  const payload = await callTool(ctx, 'geml_get', { path, address });
  if (payload === null || payload === undefined || payload === '') {
    throw new Error('章节内容为空');
  }
  const data = payload && typeof payload === 'object' && !Array.isArray(payload)
    ? payload
    : { path, address, content: payload };
  return {
    type: 'document',
    data,
    links: {
      file: { ref: `geml@file=${enc(path)}`, text: path }
    }
  };
}

async function resolveFile(path, ctx) {
  const payload = await callTool(ctx, 'geml_list', { path });
  if (payload === null || payload === undefined || payload === '') {
    throw new Error('文件清单为空');
  }
  const data = payload && typeof payload === 'object' && !Array.isArray(payload)
    ? payload
    : { path, listing: payload };
  return { type: 'file', data };
}

export async function resolve(address, options, ctx) {
  const target = parseAddress(address);
  if (target.type === 'file') return resolveFile(target.path, ctx);
  return resolveDocument(target.path, target.anchor, ctx);
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function firstString(object, keys) {
  for (const key of keys) {
    if (typeof object[key] === 'string' && object[key].trim()) return object[key].trim();
  }
  return '';
}

function looksLikeRow(row) {
  if (!isObject(row)) return false;
  const anchor = firstString(row, ['address', 'anchor', 'section', 'ref', 'id']);
  if (!anchor) return false;
  return Boolean(anchor.includes('#')) || Boolean(firstString(row, ['file', 'path', 'document', 'filePath']));
}

function findRows(value, depth = 0) {
  if (depth > 4 || value == null) return [];
  if (Array.isArray(value)) {
    if (value.some(looksLikeRow)) return value.filter(looksLikeRow);
    return value.flatMap((item) => findRows(item, depth + 1));
  }
  if (!isObject(value)) return [];
  if (looksLikeRow(value)) return [value];
  return Object.values(value).flatMap((item) => findRows(item, depth + 1));
}

function rowParts(row) {
  let path = firstString(row, ['file', 'path', 'document', 'filePath']);
  let anchor = firstString(row, ['address', 'anchor', 'section', 'ref', 'id']);
  if (anchor.includes('#')) {
    const index = anchor.lastIndexOf('#');
    if (!path) path = anchor.slice(0, index);
    anchor = anchor.slice(index);
  } else {
    anchor = `#${anchor}`;
  }
  if (!path || path === anchor || anchor.length < 2) return null;
  return { path, anchor };
}

function oneLine(values) {
  return values
    .filter((value) => typeof value === 'string' && value.trim())
    .map((value) => value.replace(/\s+/g, ' ').trim())
    .filter((value, index, list) => list.indexOf(value) === index)
    .join(' — ');
}

function rowResult(row) {
  const parts = rowParts(row);
  if (!parts) return null;
  const text = oneLine([
    firstString(row, ['title', 'heading', 'label']),
    firstString(row, ['snippet', 'excerpt', 'preview', 'text', 'match', 'line'])
  ]) || `${parts.path} ${parts.anchor}`;
  return { ref: documentRef(parts.path, parts.anchor), text: text.slice(0, 800) };
}

export const engine = {
  id: 'gateway.search:geml',
  group: 'gateway.search',
  name: 'geml',
  displayName: 'GEML 章节检索',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: ['key features', 'history save', 'GEML block address']
  }],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const text = typeof query === 'string' ? query.trim() : '';
        if (!text) throw new Error('搜索词不能为空');
        const payload = await callTool(ctx, 'geml_find', { query: text });
        const limit = Math.max(1, Number(options && options.recallLimit) || 8);
        const seen = new Set();
        const results = [];
        for (const row of findRows(payload)) {
          const item = rowResult(row);
          if (!item || seen.has(item.ref)) continue;
          seen.add(item.ref);
          results.push(item);
          if (results.length >= limit) break;
        }
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: error && error.message ? error.message : 'GEML 检索失败' }
        };
      }
    }
  }
};
