const TABLE_RE = /^table=([a-z0-9][a-z0-9_-]{0,63})(?:\?season=(\d{4}))?$/;
const NEWS_ADDRESS = 'news=latest';

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function checkAborted(signal) {
  if (signal && signal.aborted) {
    throw fail('OBJECT_ABORTED', '读取已取消');
  }
}

function ensureObject(value) {
  if (value === null || typeof value !== 'object') {
    throw fail('OBJECT_UPSTREAM_FORMAT', '上游未返回结构化数据');
  }
  return Array.isArray(value) ? { items: value } : value;
}

function textOf(content) {
  if (!Array.isArray(content)) return '';
  return content
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n');
}

function upstreamFailure(result) {
  const raw = textOf(result.content) || JSON.stringify(result.structuredContent || {});
  const text = raw.slice(0, 500);
  if (/unauthori[sz]ed|authentication|login|sign[ -]?in|401|bearer|token/i.test(text)) {
    return fail('OBJECT_AUTH_REQUIRED', `Golviva 需要登录或有效 API Key：${text}`);
  }
  if (/not[ -]?found|404|no .*(?:found|match)/i.test(text)) {
    return fail('OBJECT_NOT_FOUND', `Golviva 未找到对象：${text}`);
  }
  return fail('OBJECT_UPSTREAM_ERROR', `Golviva 返回错误：${text || '未知错误'}`);
}

function decodeResult(result) {
  if (!result || typeof result !== 'object') {
    throw fail('OBJECT_UPSTREAM_FORMAT', '上游响应为空');
  }
  if (result.isError) {
    throw upstreamFailure(result);
  }
  if (result.structuredContent !== undefined) {
    return ensureObject(result.structuredContent);
  }
  const text = textOf(result.content);
  if (!text) {
    throw fail('OBJECT_UPSTREAM_FORMAT', '上游缺少可解析内容');
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw fail('OBJECT_UPSTREAM_FORMAT', '上游文本内容不是 JSON');
  }
  return ensureObject(parsed);
}

async function callTool(ctx, source, args, signal) {
  try {
    checkAborted(signal);
    const result = await ctx.mcp.call(source, args);
    checkAborted(signal);
    return decodeResult(result);
  } catch (err) {
    if (err && typeof err.code === 'string' && err.code.startsWith('OBJECT_')) {
      throw err;
    }
    if (signal && signal.aborted) {
      throw fail('OBJECT_ABORTED', '读取已取消');
    }
    const message = err && err.message ? err.message : String(err);
    throw fail('OBJECT_UPSTREAM_ERROR', `无法调用 Golviva：${message}`);
  }
}

export async function resolve(address, { signal } = {}, ctx) {
  if (typeof address !== 'string') {
    throw fail('OBJECT_INVALID_REF', '地址必须是字符串');
  }

  const table = TABLE_RE.exec(address);
  if (table) {
    const args = { league: table[1] };
    if (table[2]) args.season = table[2];
    const data = await callTool(ctx, 'golviva_get_league_table', args, signal);
    return { type: 'table', data };
  }

  if (address === NEWS_ADDRESS) {
    const data = await callTool(ctx, 'golviva_get_news', {}, signal);
    return { type: 'news', data };
  }

  throw fail('OBJECT_INVALID_REF', `无法识别 Golviva 地址：${address}`);
}
