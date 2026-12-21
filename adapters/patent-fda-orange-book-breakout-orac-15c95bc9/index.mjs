const ADAPTER_ID = 'patent-fda-orange-book-breakout-orac-15c95bc9';

function fail(message, code) {
  throw Object.assign(new Error(message), { code });
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function parseFirstJson(response) {
  const blocks = Array.isArray(response.content) ? response.content : [];
  for (const block of blocks) {
    if (block && typeof block.text === 'string') {
      try {
        return JSON.parse(block.text);
      } catch {
        // 继续查找下一个 JSON 文本块。
      }
    }
  }
  fail('上游响应不包含可解析的 JSON 数据', 'OBJECT_READ_FAILED');
}

function decodeResult(response) {
  if (!response || response.isError) {
    fail('上游工具返回错误，未取得业务对象', 'OBJECT_READ_FAILED');
  }
  let data = response.structuredContent;
  if (data == null) data = parseFirstJson(response);
  if (!isRecord(data)) {
    fail('上游响应不是可用的对象数据', 'OBJECT_READ_FAILED');
  }
  return data;
}

async function readBook(ctx, signal) {
  const response = await ctx.mcp.call(
    'scan_fda_orange_book_cliffs',
    {},
    { signal }
  );
  return { type: 'book', data: decodeResult(response) };
}

async function readPatent(patentId, ctx, signal) {
  const response = await ctx.mcp.call(
    'analyze_patent_design_around',
    { patent_id: patentId, doe_margin: 0.25 },
    { signal }
  );
  return { type: 'patent', data: decodeResult(response) };
}

export async function resolve(address, { signal }, ctx) {
  if (address === 'book=cliffs') {
    return readBook(ctx, signal);
  }

  const match = /^patent=([A-Za-z]{2}[A-Za-z0-9/]{4,24})$/.exec(address);
  if (!match) {
    fail('未知地址；book 仅支持 book=cliffs，patent 需使用公开号', 'OBJECT_INVALID_REF');
  }

  return readPatent(match[1].toUpperCase(), ctx, signal);
}

export const adapter = { id: ADAPTER_ID };
