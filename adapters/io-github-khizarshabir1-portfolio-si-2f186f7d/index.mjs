const ADAPTER_ID = 'io-github-khizarshabir1-portfolio-si-2f186f7d';
const TICKER_RE = /^[A-Za-z0-9^][A-Za-z0-9.^=_-]{0,24}$/;

function invalidRef(message) {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseTickers(raw) {
  if (!raw) throw invalidRef('缺少股票代码');
  const tickers = raw.split(',').map((item) => item.trim().toUpperCase());
  if (tickers.some((ticker) => !TICKER_RE.test(ticker))) {
    throw invalidRef('股票代码格式无效');
  }
  return [...new Set(tickers)];
}

function parseAddress(address) {
  const match = /^(price|stock|portfolio)=(.+)$/.exec(address);
  if (!match) throw invalidRef('未知地址');
  const type = match[1];
  const tickers = parseTickers(match[2]);
  if (type !== 'portfolio' && tickers.length !== 1) {
    throw invalidRef('该对象只接受单个股票代码');
  }
  return { type, tickers };
}

function extractText(result) {
  const parts = Array.isArray(result.content) ? result.content : [];
  const part = parts.find((item) => item?.type === 'text' && typeof item.text === 'string');
  return part?.text;
}

function oneLine(text) {
  return text.replace(/\s+/g, ' ').trim().slice(0, 300);
}

function parseJsonText(result) {
  const text = extractText(result);
  if (!text) throw new Error('上游未返回可解析的数据');
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('上游返回的文本不是有效 JSON');
  }
}

function readResult(result) {
  if (!result || typeof result !== 'object') {
    throw new Error('上游未返回结果');
  }
  if (result.isError) {
    const detail = extractText(result);
    throw Object.assign(
      new Error(detail ? `上游读取失败：${oneLine(detail)}` : '上游读取失败'),
      { code: 'OBJECT_UPSTREAM_ERROR' }
    );
  }
  const data = result.structuredContent ?? parseJsonText(result);
  if (!isRecord(data)) throw new Error('上游返回的数据不符合对象格式');
  return data;
}

async function callTool(ctx, tool, args) {
  const result = await ctx.mcp.call(tool, args);
  return readResult(result);
}

function relatedLinks(type, ticker) {
  if (type === 'price') {
    return {
      stock: {
        ref: `${ADAPTER_ID}@stock=${ticker}`,
        text: `${ticker} 技术信号`
      }
    };
  }
  return {
    price: {
      ref: `${ADAPTER_ID}@price=${ticker}`,
      text: `${ticker} 最新报价`
    }
  };
}

export async function resolve(address, _options, ctx) {
  const { type, tickers } = parseAddress(address);
  let data;
  if (type === 'price') {
    data = await callTool(ctx, 'get_quote', { ticker: tickers[0] });
  } else if (type === 'stock') {
    data = await callTool(ctx, 'get_technical_signals', { ticker: tickers[0] });
  } else {
    data = await callTool(ctx, 'weekly_digest', { tickers });
  }
  const object = { type, data };
  if (type !== 'portfolio') object.links = relatedLinks(type, tickers[0]);
  return object;
}
