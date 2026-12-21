const ADAPTER = 'desktop-steward-ea9a1d11';
const ENGINE_NAME = ADAPTER;
const DEFAULT_LIMIT = 400;
const PAGE_RE = /^(.*?) \(lines (\d+)–(\d+) of (\d+)\)\n([\s\S]*)$/;
const MORE_RE = /\n… \d+ more lines\. Call again with offset \d+\.$/;
const AUTH_RE = /sign[ -]?in|not connected|offline|unauthori[sz]ed|authentication|\b401\b|\b403\b/i;

function fail(message, code = 'OBJECT_INVALID_REF') {
  return Object.assign(new Error(message), { code });
}

function enc(value) {
  return encodeURIComponent(value);
}

function dec(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    throw fail('地址中的路径编码无效', 'OBJECT_INVALID_REF');
  }
}

function refFor(address) {
  return `${ADAPTER}@${address}`;
}

function textOf(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  return content
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n');
}

function classifyMessage(message) {
  if (/outside the folders the user opened|off limits|is read-only/i.test(message)) return 'OBJECT_FORBIDDEN';
  if (/does not exist|no such file|\bENOENT\b/i.test(message)) return 'OBJECT_NOT_FOUND';
  if (/is a folder\. Use list_folder|is not a file|is a file, not a folder/i.test(message)) return 'OBJECT_WRONG_TYPE';
  if (/iCloud and not downloaded/i.test(message)) return 'OBJECT_UNAVAILABLE';
  if (/cannot read PDF or Word|cannot be read|encrypted|damaged|corrupt/i.test(message)) return 'OBJECT_UNSUPPORTED_CONTENT';
  if (AUTH_RE.test(message)) return 'OBJECT_AUTH_REQUIRED';
  return 'OBJECT_UPSTREAM_ERROR';
}

function upstreamError(result) {
  const message = textOf(result) || '上游工具返回错误';
  const code = result?._meta?.['desktopsteward/refused'] ? 'OBJECT_FORBIDDEN' : classifyMessage(message);
  return fail(message, code);
}

async function callText(ctx, tool, args) {
  let result;
  try {
    result = await ctx.mcp.call(tool, args);
  } catch (e) {
    if (typeof e?.code === 'string' && e.code.startsWith('OBJECT_')) throw e;
    const message = String(e?.message ?? e);
    throw fail(message, AUTH_RE.test(message) ? 'OBJECT_AUTH_REQUIRED' : 'OBJECT_UPSTREAM_ERROR');
  }
  if (result?.isError || result?._meta?.['desktopsteward/error'] || result?._meta?.['desktopsteward/refused']) {
    throw upstreamError(result);
  }
  return { result, text: textOf(result) };
}

function parseOffset(raw) {
  if (raw === undefined) return 0;
  const n = Number(raw);
  if (!Number.isSafeInteger(n) || n < 0) throw fail('offset 必须是非负整数', 'OBJECT_INVALID_REF');
  return n;
}

function parseLimit(raw, fallback, max) {
  if (raw === undefined) return fallback;
  const n = Number(raw);
  if (!Number.isSafeInteger(n) || n < 1 || n > max) {
    throw fail(`limit 必须是 1 到 ${max} 的整数`, 'OBJECT_INVALID_REF');
  }
  return n;
}

function parseDepth(raw) {
  if (raw === undefined) return 1;
  const n = Number(raw);
  if (!Number.isSafeInteger(n) || n < 1 || n > 4) throw fail('depth 必须是 1 到 4 的整数', 'OBJECT_INVALID_REF');
  return n;
}

function parseDoc(address) {
  const m = /^(file|pdf)=([^&]+)(?:&offset=(\d+))?(?:&limit=(\d+))?$/.exec(address);
  if (!m) throw fail('文件地址格式应为 file=<URL编码路径> 或 pdf=<URL编码路径>', 'OBJECT_INVALID_REF');
  const path = dec(m[2]);
  if (!path.trim()) throw fail('文件路径不能为空', 'OBJECT_INVALID_REF');
  if (m[1] === 'pdf' && !/\.pdf$/i.test(path)) throw fail('pdf 对象只接受 .pdf 文件路径', 'OBJECT_INVALID_REF');
  return {
    kind: m[1],
    path,
    offset: parseOffset(m[3]),
    limit: parseLimit(m[4], DEFAULT_LIMIT, 2000),
  };
}

function parseFolder(address) {
  const m = /^folder=([^&]+)(?:&depth=(\d+))?$/.exec(address);
  if (!m) throw fail('文件夹地址格式应为 folder=<URL编码路径>[&depth=N]', 'OBJECT_INVALID_REF');
  const path = dec(m[1]);
  if (!path.trim()) throw fail('文件夹路径不能为空', 'OBJECT_INVALID_REF');
  return { path, depth: parseDepth(m[2]) };
}

function parseFileSearch(address) {
  const m = /^file_search=folder=([^&]+)&q=([^&]*)&in=(name|content)(?:&max=(\d+))?$/.exec(address);
  if (!m) {
    throw fail('搜索地址格式应为 file_search=folder=<路径>&q=<关键词>&in=name|content[&max=N]', 'OBJECT_INVALID_REF');
  }
  const folder = dec(m[1]);
  const query = dec(m[2]);
  if (!folder.trim() || !query.trim()) throw fail('搜索文件夹和关键词不能为空', 'OBJECT_INVALID_REF');
  return { folder, query, in: m[3], max: parseLimit(m[4], 50, 500) };
}

function indentLevel(line) {
  let level = 0;
  while (line.startsWith('  ', level * 2)) level += 1;
  return { level, body: line.slice(level * 2) };
}

function parseFolderBody(body) {
  if (body === '(empty)' || body === '(no access)' || body.startsWith('… more items not shown')) return null;
  let m = /^\[(.*)\]$/.exec(body);
  if (m) return { kind: 'folder', name: m[1] };
  m = /^(.+?)  \(in iCloud, not downloaded to this Mac\)$/.exec(body);
  if (m) return { kind: 'icloud', name: m[1] };
  m = /^(.+?)  (\d+(?:\.\d+)? [KMGT]?B)  (\d{4}-\d{2}-\d{2})$/.exec(body);
  if (m) return { kind: 'file', name: m[1], size: m[2], date: m[3] };
  return { kind: 'unknown', name: body };
}

function joinPath(base, name) {
  if (!base) return name;
  const sep = /[\\/]$/.test(base) ? '' : (base.includes('\\') && !base.includes('/') ? '\\' : '/');
  return base + sep + name;
}

function joinPathMany(base, parts) {
  return parts.reduce((acc, part) => joinPath(acc, part), base);
}

function refForFolder(path) {
  return refFor(`folder=${enc(path)}`);
}

function refForFile(path) {
  return refFor(`file=${enc(path)}`);
}

function folderStep(line, root, stack) {
  if (!line) return null;
  if (line.includes('more items not shown')) return { truncated: true };
  const { level, body } = indentLevel(line);
  const entry = parseFolderBody(body);
  if (!entry || entry.kind === 'unknown') return null;
  const relParts = [...stack.slice(0, level), entry.name];
  const path = joinPathMany(root, relParts);
  if (entry.kind === 'folder') {
    return {
      stack: relParts,
      item: { ref: refForFolder(path), text: `[文件夹] ${entry.name}` },
    };
  }
  if (entry.kind === 'file') {
    return {
      item: { ref: refForFile(path), text: `${entry.name}  ${entry.size}  ${entry.date}` },
    };
  }
  return { unavailable: { path, text: `${entry.name} 仅在 iCloud 中，尚未下载到本机` } };
}

function parseFolderText(text, fallbackPath) {
  const lines = String(text).split(/\r?\n/);
  const root = (lines[0] || '').trim() || fallbackPath;
  const items = [];
  const unavailable = [];
  let truncated = false;
  let stack = [];
  for (const line of lines.slice(1)) {
    const step = folderStep(line, root, stack);
    if (!step) continue;
    if (step.truncated) truncated = true;
    else if (step.item) items.push(step.item);
    else if (step.unavailable) unavailable.push(step.unavailable);
    if (step.stack) stack = step.stack;
  }
  return { path: root, items, unavailable, truncated };
}

function parentPath(root) {
  if (!(root.startsWith('~/') || root.startsWith('~\\'))) return null;
  const idx = Math.max(root.lastIndexOf('/'), root.lastIndexOf('\\'));
  if (idx <= 1) return null;
  const parent = root.slice(0, idx);
  return parent === '~' ? null : parent;
}

function searchItem(body, folder, mode) {
  if (mode === 'name') {
    return { ref: refForFile(joinPath(folder, body)), text: body };
  }
  const m = /^(.*?):(\d+):(.*)$/.exec(body);
  if (!m) return null;
  return { ref: refForFile(joinPath(folder, m[1])), text: body };
}

function parseSearchText(text, folder, mode) {
  const lines = String(text).split(/\r?\n/);
  const head = lines[0] || '';
  const items = [];
  for (const raw of lines.slice(1)) {
    if (!raw.startsWith('  ')) continue;
    const item = searchItem(raw.slice(2), folder, mode);
    if (item) items.push(item);
  }
  return { head, items };
}

function parseTotal(head) {
  const m = /^(\d+)/.exec(head);
  return m ? Number(m[1]) : null;
}

function buildDocument(result, p) {
  const content = Array.isArray(result?.content) ? result.content : [];
  const image = content.find((part) => part?.type === 'image');
  if (image) {
    return {
      path: p.path,
      kind: 'image',
      mimeType: image.mimeType,
      base64: image.data,
      hasMore: false,
    };
  }
  const text = textOf(result);
  const m = PAGE_RE.exec(text);
  if (!m) return { path: p.path, kind: 'note', message: text, hasMore: false };
  const totalLines = Number(m[4]);
  const lineEnd = Number(m[3]);
  return {
    path: m[1],
    kind: 'text',
    content: m[5].replace(MORE_RE, ''),
    lineStart: Number(m[2]),
    lineEnd,
    totalLines,
    hasMore: lineEnd < totalLines,
  };
}

function documentLinks(p, data) {
  const links = {};
  if (data.hasMore) {
    links.next = {
      ref: refFor(`${p.kind}=${enc(p.path)}&offset=${data.lineEnd}&limit=${p.limit}`),
      text: '下一页',
    };
  }
  if (p.offset > 0) {
    links.prev = {
      ref: refFor(`${p.kind}=${enc(p.path)}&offset=${Math.max(0, p.offset - p.limit)}&limit=${p.limit}`),
      text: '上一页',
    };
  }
  return links;
}

async function resolveDocument(address, ctx) {
  const p = parseDoc(address);
  const { result } = await callText(ctx, 'read_file', { path: p.path, offset: p.offset, limit: p.limit });
  const data = buildDocument(result, p);
  return { type: p.kind, data, links: documentLinks(p, data) };
}

async function resolveFolder(address, ctx) {
  const p = parseFolder(address);
  const { text } = await callText(ctx, 'list_folder', { path: p.path, depth: p.depth });
  if (/ is a file, not a folder:/.test(text)) throw fail(text, 'OBJECT_WRONG_TYPE');
  const data = { ...parseFolderText(text, p.path), depth: p.depth };
  const links = {};
  const parent = parentPath(data.path);
  if (parent) links.parent = { ref: refForFolder(parent), text: '上级文件夹' };
  return { type: 'folder', data, links };
}

async function resolveSearch(address, ctx) {
  const p = parseFileSearch(address);
  const { text } = await callText(ctx, 'search_files', {
    folder: p.folder,
    query: p.query,
    in: p.in,
    max_results: p.max,
  });
  const parsed = parseSearchText(text, p.folder, p.in);
  const data = {
    folder: p.folder,
    query: p.query,
    in: p.in,
    total: parseTotal(parsed.head),
    truncated: /, first \d+|partial|too many results/i.test(parsed.head),
    items: parsed.items,
  };
  if (!parsed.items.length) data.note = parsed.head;
  return { type: 'file_search', data, links: {} };
}

function checkAbort(signal) {
  if (signal?.aborted) throw fail('操作已取消', 'OBJECT_ABORTED');
}

export async function resolve(address, { signal, version } = {}, ctx) {
  checkAbort(signal);
  if (typeof address !== 'string') throw fail('地址必须是字符串', 'OBJECT_INVALID_REF');
  if (address.startsWith('folder=')) return resolveFolder(address, ctx);
  if (address.startsWith('file_search=')) return resolveSearch(address, ctx);
  if (address.startsWith('file=') || address.startsWith('pdf=')) return resolveDocument(address, ctx);
  throw fail('未知地址：应以 file=、pdf=、folder= 或 file_search= 开头', 'OBJECT_INVALID_REF');
}

async function readableFolders(ctx) {
  const { text } = await callText(ctx, 'show_rules', {});
  const m = /^The AI can read and search: (.*)$/m.exec(text);
  if (!m) throw fail('无法从 show_rules 读取可搜索文件夹', 'OBJECT_UPSTREAM_ERROR');
  return m[1].split(', ').map((part) => part.trim()).filter(Boolean);
}

async function searchFolder(ctx, folder, query, limit) {
  const { text } = await callText(ctx, 'search_files', {
    folder,
    query,
    in: 'name',
    max_results: limit,
  });
  return parseSearchText(text, folder, 'name').items;
}

function recallLimit(options) {
  const raw = Number(options?.recallLimit);
  return Number.isFinite(raw) ? Math.max(1, Math.min(500, Math.trunc(raw))) : 50;
}

async function collectResults(ctx, folders, query, limit, signal) {
  const perFolder = Math.max(1, Math.ceil(limit / folders.length));
  const out = [];
  let lastError = null;
  for (const folder of folders) {
    if (signal?.aborted) throw fail('搜索已取消', 'OBJECT_ABORTED');
    try {
      const items = await searchFolder(ctx, folder, query, perFolder);
      out.push(...items.map((item) => ({ ref: item.ref, text: `${item.text}（${folder}）` })));
    } catch (e) {
      lastError = e;
    }
  }
  if (!out.length && lastError) throw lastError;
  return out.slice(0, limit);
}

export const engine = {
  id: `gateway.search:${ENGINE_NAME}`,
  group: 'gateway.search',
  name: ENGINE_NAME,
  displayName: 'Desktop Steward 文件名搜索',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: ['invoice', 'report.pdf', 'budget 2026'],
  }],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const q = String(query ?? '').trim();
        if (!q) throw fail('查询词不能为空', 'OBJECT_INVALID_REF');
        const folders = await readableFolders(ctx);
        if (!folders.length) throw fail('没有可搜索的已授权文件夹', 'OBJECT_FORBIDDEN');
        const results = await collectResults(ctx, folders, q, recallLimit(options), options?.signal);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (e) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: String(e?.message ?? e) },
        };
      }
    },
  },
};
