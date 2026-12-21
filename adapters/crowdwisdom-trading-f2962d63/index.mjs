const TOOLS = {
  daily: 'get_crowd_sentiment_today',
  weekly: 'get_crowd_sentiment_week',
};

const REF = /^(daily|weekly):([A-Za-z0-9^=._/-]+)$/;

function fail(message, code) {
  return Object.assign(new Error(message), code ? { code } : {});
}

function textOf(result) {
  const parts = Array.isArray(result?.content) ? result.content : [];
  const textPart = parts.find((part) => part?.type === 'text' && typeof part.text === 'string');
  return textPart?.text ?? '';
}

function readPayload(result) {
  if (result?.isError) {
    const message = textOf(result).trim() || '上游读取失败';
    const notFound = /not found|unknown|invalid|no data|not covered/i.test(message);
    throw fail(message, notFound ? 'OBJECT_NOT_FOUND' : 'UPSTREAM_ERROR');
  }

  const structured = result?.structuredContent;
  if (structured && typeof structured === 'object' && !Array.isArray(structured) && Object.keys(structured).length > 0) {
    return structured;
  }

  const text = textOf(result);
  if (!text) throw fail('上游未返回数据', 'UPSTREAM_ERROR');
  try {
    return JSON.parse(text);
  } catch {
    throw fail('上游返回内容不是 JSON', 'UPSTREAM_ERROR');
  }
}

function validate(data, cycle, ticker) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw fail('上游返回的情绪数据格式无效', 'UPSTREAM_ERROR');
  }
  if (data.error) {
    throw fail(String(data.error), 'UPSTREAM_ERROR');
  }
  if (typeof data.ticker === 'string' && data.ticker.toUpperCase() !== ticker) {
    throw fail('上游返回的标的与请求不一致', 'UPSTREAM_ERROR');
  }
  if (data.cycle && String(data.cycle).toLowerCase() !== cycle) {
    throw fail('上游返回的周期与请求不一致', 'UPSTREAM_ERROR');
  }
  if (!('ProCrowdSentimentScore' in data)) {
    throw fail('上游响应缺少 ProCrowdSentimentScore', 'UPSTREAM_ERROR');
  }
  return data;
}

export async function resolve(address, { signal } = {}, ctx) {
  const match = REF.exec(address);
  if (!match) {
    throw fail('未知地址，应为 daily:<ticker> 或 weekly:<ticker>', 'OBJECT_INVALID_REF');
  }

  const cycle = match[1];
  const ticker = match[2].toUpperCase();
  const result = await ctx.mcp.call(TOOLS[cycle], { ticker }, { signal });
  const data = validate(readPayload(result), cycle, ticker);
  return { type: 'sentiment', data };
}
