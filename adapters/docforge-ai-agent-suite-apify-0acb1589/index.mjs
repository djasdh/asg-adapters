const INVALID_REF = 'OBJECT_INVALID_REF';

const SOURCES = {
  filing: {
    tool: 'docforge1/sec-edgar-filings-mcp',
    param: 'query',
    kind: 'query'
  },
  'rss-feed': {
    tool: 'docforge1/rss-sitemap-markdown-monitor',
    param: 'url',
    kind: 'url'
  },
  table: {
    tool: 'docforge1/document-table-markdown-extractor',
    param: 'url',
    kind: 'url'
  }
};

function invalidRef(message = '未知或不完整的 DocForge 对象地址') {
  return Object.assign(new Error(message), { code: INVALID_REF });
}

function decodeQuery(encoded) {
  let value;
  try {
    value = decodeURIComponent(encoded).trim();
  } catch {
    throw invalidRef('filing 引用值不是有效的 URL 编码文本');
  }
  if (!value || value.length > 500) {
    throw invalidRef('filing 引用值必须为 1 到 500 个字符');
  }
  return value;
}

function decodeUrl(encoded) {
  let value;
  let parsed;
  try {
    value = decodeURIComponent(encoded);
    parsed = new URL(value);
  } catch {
    throw invalidRef('引用值必须是 URL 编码后的 HTTP 或 HTTPS 地址');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw invalidRef('仅支持 HTTP 或 HTTPS 地址');
  }
  return parsed.href;
}

function asObject(value) {
  if (Array.isArray(value)) return { items: value };
  if (value && typeof value === 'object') return value;
  return { value };
}

function readText(r) {
  if (!r || !Array.isArray(r.content)) return '';
  const block = r.content.find((item) => item && item.type === 'text' && typeof item.text === 'string');
  return block ? block.text : '';
}

function extractData(r) {
  if (r.structuredContent !== undefined && r.structuredContent !== null) {
    return asObject(r.structuredContent);
  }
  const text = readText(r);
  if (!text) {
    throw Object.assign(new Error('上游未返回结构化内容或文本内容'), {
      code: 'UPSTREAM_INVALID_RESPONSE'
    });
  }
  try {
    return asObject(JSON.parse(text));
  } catch {
    return { text };
  }
}

function upstreamFailure(r) {
  const message = readText(r).slice(0, 500) || 'DocForge 上游调用失败';
  const authProblem = /unauthori[sz]ed|forbidden|invalid token|api token|apify token|\b401\b|\b403\b/i.test(message);
  return Object.assign(new Error(message), {
    code: authProblem ? 'OBJECT_AUTH_REQUIRED' : 'UPSTREAM_ERROR'
  });
}

export async function resolve(address, options, ctx) {
  const match = /^([a-z][a-z-]*)=(.+)$/.exec(String(address ?? ''));
  if (!match) throw invalidRef();
  const type = match[1];
  const source = SOURCES[type];
  if (!source) throw invalidRef('不支持的 DocForge 对象类型');
  const value = source.kind === 'url' ? decodeUrl(match[2]) : decodeQuery(match[2]);
  const args = { [source.param]: value };
  const r = await ctx.mcp.call(source.tool, args, { signal: options?.signal });
  if (!r || r.isError) throw upstreamFailure(r);
  return { type, data: extractData(r) };
}
