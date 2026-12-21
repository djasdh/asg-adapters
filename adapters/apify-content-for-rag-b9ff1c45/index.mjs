const ADAPTER = 'apify-content-for-rag-b9ff1c45';
const TOOL_RSS = 'ahmed-dot-fouaad82--rss-feed-reader';
const TOOL_PODCAST = 'ahmed-dot-fouaad82--podcast-published-transcripts';
const TOOL_PDF = 'ahmed-dot-fouaad82--public-pdf-text';

function fail(message, code = 'OBJECT_INVALID_REF') {
  return Object.assign(new Error(message), { code });
}

function invalid(message) {
  return fail(message, 'OBJECT_INVALID_REF');
}

function decodePart(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    throw invalid('地址编码无效');
  }
}

function ensureUrl(value, label) {
  if (!/^https?:\/\//i.test(value)) throw invalid(`${label}必须是 http(s) URL`);
  return value;
}

function encodePair(first, second) {
  return `${encodeURIComponent(first)}|${encodeURIComponent(second)}`;
}

function splitPair(raw) {
  const parts = raw.split('|');
  if (parts.length !== 2 || !parts[0] || !parts[1]) throw invalid('地址缺少必要部分');
  return [decodePart(parts[0]), decodePart(parts[1])];
}

function clampInt(value, min, max) {
  const number = Number(value);
  if (!Number.isFinite(number)) return min;
  return Math.min(max, Math.max(min, Math.trunc(number)));
}

function oneLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function contentText(result) {
  const content = result?.content;
  if (!Array.isArray(content)) return '';
  return content
    .filter((item) => item && typeof item.text === 'string')
    .map((item) => item.text)
    .join('\n');
}

function parseJsonText(text) {
  const value = String(text ?? '').trim();
  if (!value) return null;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function upstreamError(message) {
  const text = String(message || '上游读取失败');
  const code = /401|unauthor|auth|token|login/i.test(text)
    ? 'OBJECT_AUTH_REQUIRED'
    : 'UPSTREAM_ERROR';
  return Object.assign(new Error(text.slice(0, 300)), { code });
}

function unwrapResult(result) {
  if (result?.isError) throw upstreamError(contentText(result) || '上游工具返回错误');
  if (result?.structuredContent !== undefined) return result.structuredContent;
  const parsed = parseJsonText(contentText(result));
  if (parsed === null) throw upstreamError('上游返回无法解析');
  return parsed;
}

async function callTool(ctx, tool, args) {
  let result;
  try {
    result = await ctx.mcp.call(tool, args);
  } catch (err) {
    throw upstreamError(err?.message || String(err));
  }
  return unwrapResult(result);
}

function findRows(value, depth = 0) {
  if (Array.isArray(value)) return value;
  if (!value || typeof value !== 'object' || depth > 3) return [];
  const keys = ['items', 'results', 'rows', 'datasetItems', 'pages', 'transcripts', 'records', 'data'];
  for (const key of keys) {
    if (!(key in value)) continue;
    const rows = findRows(value[key], depth + 1);
    if (rows.length) return rows;
  }
  return [];
}

function rowText(row, max = 400) {
  const title = oneLine(row?.title ?? row?.name ?? '');
  const summary = oneLine(row?.summary ?? row?.description ?? row?.text ?? row?.content ?? '');
  const combined =
    title && summary && !summary.startsWith(title)
      ? `${title} — ${summary}`
      : title || summary;
  return combined.slice(0, max);
}

function postKey(row) {
  const key = row?.url ?? row?.link ?? row?.guid ?? row?.id;
  return typeof key === 'string' && key.trim() ? key.trim() : '';
}

function episodeKey(row, index) {
  const key =
    row?.url ??
    row?.episodeUrl ??
    row?.guid ??
    row?.id ??
    row?.episodeGuid ??
    row?.title;
  if (typeof key === 'string' && key.trim()) return key.trim();
  return `#${index}`;
}

function pickRow(rows, token, keyFn) {
  if (/^#\d+$/.test(token)) {
    const index = Number(token.slice(1));
    return rows[index] ?? null;
  }
  for (let index = 0; index < rows.length; index += 1) {
    if (keyFn(rows[index], index) === token) return rows[index];
  }
  return null;
}

async function readRss(ctx, feedUrl, options = {}) {
  const args = {
    startUrls: [{ url: feedUrl }],
    maxResults: clampInt(options.max ?? 25, 1, 100),
  };
  if (options.keyword) args.keyword = options.keyword;
  if (options.since) args.since = options.since;
  const data = await callTool(ctx, TOOL_RSS, args);
  return findRows(data).filter((row) => row && typeof row === 'object');
}

async function readPodcast(ctx, feedUrl, options = {}) {
  const args = {
    startUrls: [{ url: feedUrl }],
    maxResults: clampInt(options.max ?? 10, 1, 50),
  };
  const data = await callTool(ctx, TOOL_PODCAST, args);
  return findRows(data).filter((row) => row && typeof row === 'object');
}

async function readPdf(ctx, url, options = {}) {
  const args = {
    startUrls: [{ url }],
    maxResults: clampInt(options.max ?? 50, 1, 200),
  };
  const data = await callTool(ctx, TOOL_PDF, args);
  return findRows(data).filter((row) => row && typeof row === 'object');
}

async function resolveRss(raw, ctx) {
  const feedUrl = ensureUrl(decodePart(raw), 'RSS 地址');
  const rows = await readRss(ctx, feedUrl, { max: 25 });
  const items = rows
    .map((row) => {
      const key = postKey(row);
      if (!key) return null;
      return {
        ref: `${ADAPTER}@post=${encodePair(feedUrl, key)}`,
        text: rowText(row),
      };
    })
    .filter(Boolean);
  return { type: 'rss-feed', data: { feedUrl, items } };
}

async function resolvePost(raw, ctx) {
  const [feedRaw, token] = splitPair(raw);
  const feedUrl = ensureUrl(feedRaw, 'RSS 地址');
  const rows = await readRss(ctx, feedUrl, { max: 50 });
  const row = pickRow(rows, token, postKey);
  if (!row) throw fail('未在订阅源中找到该条目', 'OBJECT_NOT_FOUND');
  return { type: 'post', data: { feedUrl, ...row } };
}

async function resolvePodcast(raw, ctx) {
  const feedUrl = ensureUrl(decodePart(raw), '播客订阅地址');
  const rows = await readPodcast(ctx, feedUrl, { max: 10 });
  const items = rows.map((row, index) => {
    const key = episodeKey(row, index);
    return {
      ref: `${ADAPTER}@transcript=${encodePair(feedUrl, key)}`,
      text: rowText(row),
    };
  });
  return { type: 'podcast', data: { feedUrl, items } };
}

async function resolveTranscript(raw, ctx) {
  const [feedRaw, token] = splitPair(raw);
  const feedUrl = ensureUrl(feedRaw, '播客订阅地址');
  const rows = await readPodcast(ctx, feedUrl, { max: 25 });
  const row = pickRow(rows, token, episodeKey);
  if (!row) throw fail('未在该播客订阅中找到对应文字稿', 'OBJECT_NOT_FOUND');
  return {
    type: 'transcript',
    data: { feedUrl, episodeKey: token, ...row },
  };
}

function normalizePage(row, index) {
  const pageNumber = row?.pageNumber ?? row?.page ?? row?.index ?? index + 1;
  const text = String(row?.text ?? row?.content ?? row?.markdown ?? '');
  return { ...row, pageNumber, text };
}

async function resolvePdf(raw, ctx) {
  const url = ensureUrl(decodePart(raw), 'PDF 地址');
  const rows = await readPdf(ctx, url, { max: 50 });
  const pages = rows.map((row, index) => normalizePage(row, index));
  const text = pages
    .map((page) => page.text)
    .filter(Boolean)
    .join('\n\n');
  return {
    type: 'pdf',
    data: { url, pageCount: pages.length, pages, text },
  };
}

export async function resolve(address, { signal, version }, ctx) {
  const match = /^([a-z-]+)=(.*)$/.exec(String(address || ''));
  if (!match) throw invalid('未知地址格式');
  const [, type, raw] = match;
  if (type === 'rss-feed') return resolveRss(raw, ctx);
  if (type === 'post') return resolvePost(raw, ctx);
  if (type === 'podcast') return resolvePodcast(raw, ctx);
  if (type === 'transcript') return resolveTranscript(raw, ctx);
  if (type === 'pdf') return resolvePdf(raw, ctx);
  throw invalid('未知对象类型');
}

function parseQuery(query) {
  const text = String(query ?? '').trim();
  if (!text) return null;
  const match = /^(\S+)(?:\s+([\s\S]+))?$/.exec(text);
  if (!match) return null;
  if (!/^https?:\/\//i.test(match[1])) return null;
  return { url: match[1], keyword: oneLine(match[2] || '') };
}

function toSearchResult(feedUrl, row) {
  const key = postKey(row);
  if (!key) return null;
  return {
    ref: `${ADAPTER}@post=${encodePair(feedUrl, key)}`,
    text: rowText(row) || key,
  };
}

export const engine = {
  id: `gateway.search:${ADAPTER}`,
  group: 'gateway.search',
  name: ADAPTER,
  displayName: 'Apify 内容检索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['https://hnrss.org/frontpage AI'],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const parsed = parseQuery(query);
        if (!parsed) {
          throw new Error('查询需以 RSS/Atom 订阅地址开头，可在空格后附加关键词');
        }
        const limit = clampInt(options?.recallLimit ?? 10, 1, 50);
        const rows = await readRss(ctx, parsed.url, {
          max: limit,
          keyword: parsed.keyword,
        });
        const results = rows
          .map((row) => toSearchResult(parsed.url, row))
          .filter(Boolean)
          .slice(0, limit);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (err) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: err?.message || '搜索失败' },
        };
      }
    },
  },
};
