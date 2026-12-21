const ADAPTER = 'webextract-9416a94a';
const TOOL = 'extract_url';
const AUTH_HINT = /402|payment required|prepaid|credit|api[ -]?key|unauthori[sz]ed|quota|daily limit|free (?:calls|tier|limit)|rate limit/i;

function fail(message, code) {
  const error = new Error(message);
  error.code = code;
  throw error;
}

function invalidRef(message = '地址格式无效') {
  fail(message, 'OBJECT_INVALID_REF');
}

function notFound(message) {
  fail(message, 'OBJECT_NOT_FOUND');
}

function upstreamError(message) {
  fail(message, 'OBJECT_UPSTREAM_ERROR');
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function httpUrl(value) {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.href : null;
  } catch {
    return null;
  }
}

function parseUrl(raw) {
  let text;
  try {
    text = decodeURIComponent(raw);
  } catch {
    invalidRef('网页地址编码无效');
  }
  const url = httpUrl(text);
  if (!url) invalidRef('网页地址无效，仅支持 http/https');
  return url;
}

function parseTable(raw) {
  const hash = raw.lastIndexOf('#');
  if (hash <= 0) invalidRef('表格地址缺少 #索引');
  const indexText = raw.slice(hash + 1);
  if (!/^(0|[1-9]\d*)$/.test(indexText)) invalidRef('表格索引应为非负整数');
  const index = Number(indexText);
  if (!Number.isSafeInteger(index)) invalidRef('表格索引过大');
  return { url: parseUrl(raw.slice(0, hash)), index };
}

function parseAddress(address) {
  if (typeof address !== 'string') invalidRef();
  const sep = address.indexOf('=');
  if (sep < 1 || sep === address.length - 1) invalidRef('地址应形如 type=值');
  const type = address.slice(0, sep);
  const value = address.slice(sep + 1);
  if (type === 'product' || type === 'web-page') return { type, url: parseUrl(value) };
  if (type === 'table') return { type, ...parseTable(value) };
  invalidRef('未知对象类型');
}

function pageRef(url) {
  return `${ADAPTER}@web-page=${encodeURIComponent(url)}`;
}

function productRef(url) {
  return `${ADAPTER}@product=${encodeURIComponent(url)}`;
}

function tableRef(url, index) {
  return `${ADAPTER}@table=${encodeURIComponent(url)}#${index}`;
}

function toolMessage(result) {
  const structured = result?.structuredContent;
  if (isRecord(structured)) {
    if (typeof structured.message === 'string') return structured.message;
    if (typeof structured.error === 'string') return structured.error;
  }
  if (Array.isArray(result?.content)) {
    const part = result.content.find((item) => item?.type === 'text' && typeof item.text === 'string');
    if (part) return part.text;
  }
  return '上游工具调用失败';
}

function failTool(result) {
  const message = toolMessage(result);
  if (AUTH_HINT.test(message)) {
    fail(`上游需要有效凭据或免费额度已用尽：${message}`, 'OBJECT_AUTH_REQUIRED');
  }
  upstreamError(`网页提取失败：${message}`);
}

async function callUpstream(ctx, url) {
  try {
    return await ctx.mcp.call(TOOL, { url });
  } catch (error) {
    if (AUTH_HINT.test(String(error?.message ?? ''))) {
      fail(`上游需要有效凭据：${error.message}`, 'OBJECT_AUTH_REQUIRED');
    }
    throw error;
  }
}

function parseTextResult(result) {
  const part = Array.isArray(result?.content)
    ? result.content.find((item) => item?.type === 'text' && typeof item.text === 'string')
    : null;
  if (!part) upstreamError('上游未返回可解析的文本');
  try {
    return JSON.parse(part.text);
  } catch {
    upstreamError('上游返回的文本不是 JSON');
  }
}

async function extractPage(ctx, url) {
  const result = await callUpstream(ctx, url);
  if (result?.isError) failTool(result);
  const payload = result?.structuredContent ?? parseTextResult(result);
  if (!isRecord(payload) || typeof payload.url !== 'string' || typeof payload.markdown !== 'string') {
    upstreamError('上游响应缺少网页提取结构');
  }
  return payload;
}

function pageUrl(extraction, requested) {
  const finalUrl = typeof extraction.final_url === 'string' ? httpUrl(extraction.final_url) : null;
  return finalUrl ?? httpUrl(extraction.url) ?? requested;
}

function pageTitle(extraction, url) {
  return typeof extraction.title === 'string' && extraction.title ? extraction.title : url;
}

function hasProduct(value) {
  return isRecord(value) && Object.keys(value).length > 0;
}

function validTable(table) {
  return isRecord(table) && Array.isArray(table.headers) && Array.isArray(table.rows) && isRecord(table.checks);
}

function tableLinks(tables, url) {
  const links = {};
  if (Array.isArray(tables)) {
    tables.forEach((table, index) => {
      if (validTable(table)) {
        links[`table_${index}`] = { ref: tableRef(url, index), text: `表格 ${index + 1}` };
      }
    });
  }
  return links;
}

function productLabel(extraction, url) {
  const product = extraction.product;
  if (typeof product?.name === 'string' && product.name) return product.name;
  return `${pageTitle(extraction, url)} 的商品信息`;
}

function pageLinks(extraction, url) {
  const links = tableLinks(extraction.tables, url);
  if (hasProduct(extraction.product)) {
    links.product = { ref: productRef(url), text: productLabel(extraction, url) };
  }
  return links;
}

function pageData(extraction, url) {
  return {
    url,
    final_url: url,
    title: typeof extraction.title === 'string' ? extraction.title : null,
    markdown: extraction.markdown,
    word_count: typeof extraction.word_count === 'number' ? extraction.word_count : null,
    metadata: isRecord(extraction.metadata) ? extraction.metadata : null,
    content_source: typeof extraction.content_source === 'string' ? extraction.content_source : null
  };
}

function productObject(extraction, url) {
  if (!hasProduct(extraction.product)) notFound('该网页未识别到商品');
  const title = pageTitle(extraction, url);
  const data = { ...extraction.product, page: { url, title } };
  const links = {
    page: { ref: pageRef(url), text: title },
    ...tableLinks(extraction.tables, url)
  };
  return { type: 'product', data, links };
}

function tableObject(extraction, url, index) {
  const tables = Array.isArray(extraction.tables) ? extraction.tables : [];
  if (index >= tables.length) notFound(`该网页没有索引为 ${index} 的表格`);
  const table = tables[index];
  if (!validTable(table)) upstreamError('上游返回的表格结构无效');
  const title = pageTitle(extraction, url);
  const links = { page: { ref: pageRef(url), text: title } };
  if (hasProduct(extraction.product)) {
    links.product = { ref: productRef(url), text: productLabel(extraction, url) };
  }
  return {
    type: 'table',
    data: { ...table, index, page: { url, title } },
    links
  };
}

export async function resolve(address, _options, ctx) {
  const parsed = parseAddress(address);
  const extraction = await extractPage(ctx, parsed.url);
  const url = pageUrl(extraction, parsed.url);
  if (parsed.type === 'web-page') {
    return { type: 'web-page', data: pageData(extraction, url), links: pageLinks(extraction, url) };
  }
  if (parsed.type === 'product') return productObject(extraction, url);
  return tableObject(extraction, url, parsed.index);
}
