const ADAPTER_ID = 'sweetcornna-free-search-95bff603';
const SEARCH_SOURCE = 'free_search_search';
const EXEC_SOURCE = 'free_search_exec';
const PAGE_CONTENT_LIMIT = 12000;
const SEARCH_LIMIT_MAX = 50;

function oneLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function safeMessage(error) {
  const message = error && error.message ? error.message : String(error);
  return oneLine(message).slice(0, 500) || '未知错误';
}

function extractText(result) {
  if (!result) return '';
  if (typeof result === 'string') return result;
  if (Array.isArray(result.content)) {
    const parts = result.content
      .filter((part) => part && typeof part.text === 'string')
      .map((part) => part.text);
    if (parts.length > 0) return parts.join('\n');
  }
  if (result.structuredContent !== undefined) {
    return typeof result.structuredContent === 'string'
      ? result.structuredContent
      : JSON.stringify(result.structuredContent);
  }
  return '';
}

async function callText(ctx, tool, args) {
  const result = await ctx.mcp.call(tool, args);
  const text = extractText(result);
  if (result && result.isError) {
    throw new Error(text || `${tool} 调用失败`);
  }
  if (!text) {
    throw new Error(`${tool} 未返回文本`);
  }
  return text;
}

function encodeDocumentRef(url) {
  const token = Buffer.from(url, 'utf8').toString('base64url');
  return `${ADAPTER_ID}@document=${token}`;
}

function decodeDocumentRef(address) {
  const match = /^document=([A-Za-z0-9_-]+)$/.exec(address);
  if (!match) throw new Error('地址格式不是 document=<base64url(URL)>');
  const url = Buffer.from(match[1], 'base64url').toString('utf8');
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error('文档地址中的 URL 无法解析');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('文档地址只允许 http 或 https URL');
  }
  return parsed.href;
}

function cleanUrl(value) {
  return String(value).trim().replace(/[.,;:!?)\]]+$/g, '');
}

function extractMarkdownLinks(line) {
  const links = [];
  for (const match of line.matchAll(/\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)/g)) {
    links.push({
      title: match[1],
      url: cleanUrl(match[2]),
      tail: line.slice((match.index ?? 0) + match[0].length)
    });
  }
  return links;
}

function extractRawLinks(line) {
  const links = [];
  for (const match of line.matchAll(/https?:\/\/[^\s<>"')]+/g)) {
    links.push({
      title: '',
      url: cleanUrl(match[0]),
      tail: line.replace(match[0], '')
    });
  }
  return links;
}

function nextLineSnippet(lines, index) {
  const next = oneLine(lines[index + 1]);
  if (!next || /https?:\/\//.test(next) || /^#{1,6}\s/.test(next)) return '';
  return next.slice(0, 300);
}

function parseSearch(markdown, limit) {
  const lines = String(markdown).split(/\r?\n/);
  const results = [];
  const seen = new Set();

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index].trim();
    if (!line) continue;

    let links = extractMarkdownLinks(line);
    if (links.length === 0) links = extractRawLinks(line);

    for (const link of links) {
      if (!link.url || seen.has(link.url)) continue;
      seen.add(link.url);

      const tail = oneLine(link.tail.replace(/^[\s—–\-:]+/, ''));
      const snippet = tail || nextLineSnippet(lines, index);
      const text = oneLine(
        [oneLine(link.title), snippet, link.url].filter(Boolean).join(' — ')
      );

      results.push({ ref: encodeDocumentRef(link.url), text });
      if (results.length >= limit) return results;
    }
  }

  return results;
}

function buildFetchCode(url) {
  return `async () => {
  const url = ${JSON.stringify(url)};
  const page = await web.fetch(url);
  const output = (page && typeof page === 'object')
    ? Object.assign({}, page)
    : { url, content: String(page) };
  if (typeof output.content === 'string') {
    output.content_truncated = output.content.length > ${PAGE_CONTENT_LIMIT};
    output.content = output.content.slice(0, ${PAGE_CONTENT_LIMIT});
  }
  return JSON.stringify(output);
}`;
}

async function fetchDocument(ctx, url) {
  const text = await callText(ctx, EXEC_SOURCE, {
    code: buildFetchCode(url),
    max_tokens: 20000,
    timeout_s: 30
  });

  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('上游网页读取结果不是有效的 JSON');
  }

  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('上游网页读取结果不是对象');
  }
  if (typeof data.url !== 'string' || !data.url) {
    data.url = url;
  }
  return data;
}

function mapFetchError(error) {
  if (error && typeof error.code === 'string' && error.code.startsWith('OBJECT_')) {
    return error;
  }

  const message = safeMessage(error);
  const lower = message.toLowerCase();

  if (/(401|403|unauthorized|forbidden|auth|login|sign[ -]?in)/.test(lower)) {
    return Object.assign(new Error(`读取文档需要登录或授权：${message}`), {
      code: 'OBJECT_AUTH_REQUIRED'
    });
  }
  if (/(404|not found|no such)/.test(lower)) {
    return Object.assign(new Error(`文档不存在或不可访问：${message}`), {
      code: 'OBJECT_NOT_FOUND'
    });
  }
  return Object.assign(new Error(`读取文档失败：${message}`), {
    code: 'OBJECT_FETCH_FAILED'
  });
}

export async function resolve(address, { signal, version }, ctx) {
  let url;
  try {
    url = decodeDocumentRef(address);
  } catch (error) {
    throw Object.assign(new Error(`无效文档地址：${safeMessage(error)}`), {
      code: 'OBJECT_INVALID_REF'
    });
  }

  try {
    const data = await fetchDocument(ctx, url);
    return { type: 'document', data };
  } catch (error) {
    throw mapFetchError(error);
  }
}

export const engine = {
  id: 'gateway.search:sweetcornna-free-search-95bff603',
  group: 'gateway.search',
  name: 'sweetcornna-free-search-95bff603',
  displayName: 'free-search-mcp 网络搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: [
        'Rust programming language official documentation',
        'climate change latest assessment report'
      ]
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const textQuery = oneLine(query);
        if (!textQuery) throw new Error('查询词不能为空');

        const requested = Number(options && options.recallLimit);
        const limit = Math.max(
          1,
          Math.min(
            SEARCH_LIMIT_MAX,
            Number.isFinite(requested) && requested > 0
              ? Math.trunc(requested)
              : 10
          )
        );

        const markdown = await callText(ctx, SEARCH_SOURCE, {
          query: textQuery,
          limit
        });
        const results = parseSearch(markdown, limit);

        return {
          ok: true,
          latencyMs: Date.now() - started,
          results
        };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: {
            kind: 'api',
            message: safeMessage(error)
          }
        };
      }
    }
  }
};
