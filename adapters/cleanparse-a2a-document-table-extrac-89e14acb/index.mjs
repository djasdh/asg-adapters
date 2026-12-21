const ADAPTER_ID = 'cleanparse-a2a-document-table-extrac-89e14acb';
const AUTH_PATTERN = /\b(?:401|403)\b|api[\s_-]*key|unauthori[sz]ed|forbidden/i;
const NOT_FOUND_PATTERN = /\b404\b|not found/i;

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function unavailable(message) {
  return fail('OBJECT_UNAVAILABLE', message);
}

function invalidRef(message) {
  return fail('OBJECT_INVALID_REF', message);
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function contentText(content) {
  if (!Array.isArray(content)) return '';
  const parts = [];
  for (const part of content) {
    if (part?.type === 'text' && typeof part.text === 'string') parts.push(part.text);
  }
  return parts.join('\n').trim();
}

function mapFailure(cause) {
  const raw = String(cause?.message ?? cause ?? '').trim().slice(0, 300);
  if (AUTH_PATTERN.test(raw)) {
    return fail('OBJECT_AUTH_REQUIRED', `上游要求有效的 CleanParse API Key：${raw || '未授权'}`);
  }
  if (NOT_FOUND_PATTERN.test(raw)) {
    return fail('OBJECT_NOT_FOUND', `上游未找到目标：${raw}`);
  }
  return unavailable(`上游调用失败：${raw || '无错误信息'}`);
}

function parsePayload(result) {
  const structured = result?.structuredContent;
  if (structured !== undefined && structured !== null) return structured;
  const text = contentText(result?.content);
  if (!text) throw unavailable('上游未返回可解析内容');
  try {
    return JSON.parse(text);
  } catch {
    throw unavailable('上游返回内容不是 JSON');
  }
}

async function callTool(ctx, tool, args) {
  let result;
  try {
    result = await ctx.mcp.call(tool, args);
  } catch (cause) {
    throw mapFailure(cause);
  }
  if (result?.isError) {
    throw mapFailure(contentText(result.content) || '上游工具返回错误');
  }
  return parsePayload(result);
}

function parseHttpUrl(value) {
  if (typeof value !== 'string' || !value || value.length > 4096) {
    throw invalidRef('URL 为空或过长');
  }
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw invalidRef('URL 格式无效');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw invalidRef('仅支持 http/https URL');
  }
  return value;
}

function parseDocumentAddress(address) {
  const match = /^document=url=(.+)$/.exec(address);
  if (!match) throw invalidRef('文档地址应为 document=url=<http(s) URL>');
  return parseHttpUrl(match[1]);
}

function parseTableAddress(address) {
  const match = /^table=url=(.+)&index=(0|[1-9]\d*)$/.exec(address);
  if (!match) {
    throw invalidRef('表格地址应为 table=url=<编码后的 URL>&index=<非负整数>');
  }
  let decoded;
  try {
    decoded = decodeURIComponent(match[1]);
  } catch {
    throw invalidRef('表格地址中的 URL 编码无效');
  }
  const index = Number(match[2]);
  if (!Number.isSafeInteger(index)) throw invalidRef('表格序号过大');
  return { url: parseHttpUrl(decoded), index };
}

function documentRef(url) {
  return `${ADAPTER_ID}@document=url=${url}`;
}

function findTables(payload) {
  if (Array.isArray(payload)) return payload;
  if (!isRecord(payload)) return null;
  if (Array.isArray(payload.tables)) return payload.tables;
  return isRecord(payload.data) ? findTables(payload.data) : null;
}

async function resolveDocument(address, ctx) {
  const url = parseDocumentAddress(address);
  const data = await callTool(ctx, 'extract_document', { url });
  if (!isRecord(data)) throw unavailable('文档提取结果不是对象');
  return { type: 'document', data };
}

async function resolveTable(address, ctx) {
  const { url, index } = parseTableAddress(address);
  const payload = await callTool(ctx, 'extract_tables', { url });
  const tables = findTables(payload);
  if (!tables) throw unavailable('表格提取响应中缺少 tables 数组');
  if (index >= tables.length) {
    throw fail('OBJECT_NOT_FOUND', `该文档仅有 ${tables.length} 个表格，序号 ${index} 不存在`);
  }
  if (tables[index] === null || tables[index] === undefined) {
    throw unavailable('上游返回了空表格');
  }
  return {
    type: 'table',
    data: { index, table: tables[index] },
    links: {
      document: {
        ref: documentRef(url),
        text: '来源文档（extract_document）'
      }
    }
  };
}

export async function resolve(address, _options, ctx) {
  if (typeof address !== 'string') throw invalidRef('地址必须是字符串');
  if (address.startsWith('document=')) return resolveDocument(address, ctx);
  if (address.startsWith('table=')) return resolveTable(address, ctx);
  throw invalidRef('未知对象类型，仅支持 document 与 table');
}
