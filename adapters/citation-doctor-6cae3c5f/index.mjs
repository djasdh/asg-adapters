// Citation Doctor 单源适配器
// 仅通过 ctx.mcp.call 只读调用上游 check_citations。
const ADAPTER_ID = 'citation-doctor-6cae3c5f';
const SOURCE = 'citation_doctor_check_citations';
const VERDICTS = new Set(['live', 'moved', 'dead', 'blocked', 'unreachable']);

function objectError(code, message) {
  return Object.assign(new Error(message), { code });
}

function errorText(response) {
  const text = response?.content?.[0]?.text;
  return typeof text === 'string' && text ? text.slice(0, 300) : '未知错误';
}

function parseContentText(response) {
  const text = response?.content?.[0]?.text;
  if (typeof text !== 'string') throw new Error('上游响应缺少结构化内容');
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('上游响应不是有效 JSON');
  }
}

function isReportShape(data) {
  return Boolean(data) && typeof data === 'object'
    && Array.isArray(data.results)
    && Boolean(data.summary) && typeof data.summary === 'object';
}

function parseReport(response) {
  if (!response || response.isError) {
    throw new Error(`上游读取失败: ${errorText(response)}`);
  }
  const data = response.structuredContent ?? parseContentText(response);
  if (!isReportShape(data)) throw new Error('上游响应结构无效');
  return data;
}

async function checkCitations(ctx, args) {
  const response = await ctx.mcp.call(SOURCE, args);
  return parseReport(response);
}

function isHttpUrl(value) {
  return typeof value === 'string' && /^https?:\/\/\S+$/.test(value);
}

function decodeComponent(encoded, label) {
  try {
    return decodeURIComponent(encoded);
  } catch {
    throw objectError('OBJECT_INVALID_REF', `${label} 地址编码无效`);
  }
}

function citationAddress(url) {
  return `citation=${encodeURIComponent(url)}`;
}

function fullRef(address) {
  return `${ADAPTER_ID}@${address}`;
}

function citationRef(url) {
  return fullRef(citationAddress(url));
}

function orNull(value) {
  return value === undefined ? null : value;
}

function normalizeCitation(row) {
  if (!row || typeof row !== 'object') throw new Error('上游 citation 记录无效');
  if (typeof row.url !== 'string') throw new Error('上游 citation 记录缺少 url');
  if (!VERDICTS.has(row.verdict)) {
    throw new Error(`上游 citation verdict 非法: ${String(row.verdict)}`);
  }
  const record = {
    url: row.url,
    status: orNull(row.status),
    verdict: row.verdict,
    final_url: orNull(row.final_url),
  };
  if (row.error != null) record.error = row.error;
  return record;
}

async function resolveCitation(encoded, ctx) {
  const url = decodeComponent(encoded, 'citation');
  if (!isHttpUrl(url)) {
    throw objectError('OBJECT_INVALID_REF', 'citation 需要 http/https URL');
  }
  const report = await checkCitations(ctx, { urls: [url] });
  const row = report.results.find((item) => item && item.url === url);
  if (!row) throw objectError('OBJECT_NOT_FOUND', `未返回该 URL 的检查结果: ${url}`);
  const data = normalizeCitation(row);
  const result = { type: 'citation', data };
  if (data.verdict === 'moved' && isHttpUrl(data.final_url)) {
    result.links = {
      final: {
        ref: citationRef(data.final_url),
        text: `重定向后的地址: ${data.final_url}`,
      },
    };
  }
  return result;
}

function decodeDocument(encoded) {
  const text = decodeComponent(encoded, 'document');
  if (!text.trim()) throw objectError('OBJECT_INVALID_REF', 'document 文本不能为空');
  return text;
}

function decorateRow(row) {
  const record = normalizeCitation(row);
  record.ref = citationRef(record.url);
  if (record.verdict === 'moved' && isHttpUrl(record.final_url)) {
    record.final_ref = citationRef(record.final_url);
  }
  return record;
}

async function resolveDocument(encoded, ctx) {
  const text = decodeDocument(encoded);
  const report = await checkCitations(ctx, { document_text: text });
  const results = report.results.map(decorateRow);
  return {
    type: 'document',
    data: {
      tool: typeof report.tool === 'string' ? report.tool : 'check_citations',
      version: typeof report.version === 'string' ? report.version : null,
      source: typeof report.source === 'string' ? report.source : 'document_text',
      urls_checked: typeof report.urls_checked === 'number'
        ? report.urls_checked
        : results.length,
      summary: report.summary,
      results,
    },
  };
}

export async function resolve(address, _options, ctx) {
  if (typeof address !== 'string') {
    throw objectError('OBJECT_INVALID_REF', '地址必须是字符串');
  }
  if (address.startsWith('citation=')) {
    return resolveCitation(address.slice('citation='.length), ctx);
  }
  if (address.startsWith('document=')) {
    return resolveDocument(address.slice('document='.length), ctx);
  }
  throw objectError('OBJECT_INVALID_REF', `未知地址: ${address}`);
}
