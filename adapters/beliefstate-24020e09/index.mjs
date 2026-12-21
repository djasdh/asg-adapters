const ADAPTER = 'beliefstate-24020e09';
const TICKER = /^[A-Z][A-Z0-9.-]{0,11}$/;

function invalidRef(message = '未知地址') {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function normalizeTicker(value) {
  const ticker = String(value ?? '').trim().toUpperCase();
  if (!TICKER.test(ticker)) throw invalidRef('无效的股票代码');
  return ticker;
}

function textContent(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  return content
    .filter((item) => item?.type === 'text' && typeof item.text === 'string')
    .map((item) => item.text)
    .join(' ')
    .trim();
}

function decodeResult(result) {
  if (result?.isError) {
    const message = textContent(result) || '上游返回错误';
    const isAuth = /auth|api.?key|unauthor|forbidden|401|403/i.test(message);
    const code = isAuth ? 'OBJECT_AUTH_REQUIRED' : 'OBJECT_UPSTREAM_ERROR';
    throw Object.assign(new Error(message), { code });
  }
  if (result?.structuredContent !== undefined && result?.structuredContent !== null) {
    return result.structuredContent;
  }
  const text = textContent(result);
  if (!text) throw Object.assign(new Error('上游未返回数据'), { code: 'OBJECT_UPSTREAM_ERROR' });
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

async function readTool(name, args, ctx) {
  const result = await ctx.mcp.call(name, args);
  return decodeResult(result);
}

export async function resolve(address, _options, ctx) {
  const match = /^(filing|company)=(.+)$/.exec(address);
  if (!match) throw invalidRef();
  const type = match[1];
  const ticker = normalizeTicker(match[2]);
  if (type === 'filing') {
    const filings = await readTool('get_news', { ticker }, ctx);
    return { type: 'filing', data: { ticker, filings } };
  }
  const snapshot = await readTool('get_company_snapshot', { ticker }, ctx);
  return { type: 'company', data: { ticker, snapshot } };
}

function singleLine(value) {
  let text;
  try {
    text = JSON.stringify(value);
  } catch {
    text = String(value);
  }
  if (text === undefined) text = String(value);
  return text.replace(/\s+/g, ' ').slice(0, 800);
}

export const engine = {
  id: 'gateway.search:beliefstate-24020e09',
  group: 'gateway.search',
  name: 'beliefstate',
  displayName: 'BeliefState SEC 文件',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['NVDA']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, _options, ctx) {
      const started = Date.now();
      const elapsed = () => Date.now() - started;
      const ticker = String(query ?? '').trim().toUpperCase();
      if (!TICKER.test(ticker)) {
        return { ok: true, latencyMs: elapsed(), results: [] };
      }
      try {
        const filings = await readTool('get_news', { ticker }, ctx);
        return {
          ok: true,
          latencyMs: elapsed(),
          results: [
            {
              ref: `${ADAPTER}@filing=${ticker}`,
              text: `${ticker} SEC 文件与公告：${singleLine(filings)}`
            }
          ]
        };
      } catch (error) {
        return {
          ok: false,
          latencyMs: elapsed(),
          error: {
            kind: 'api',
            message: error?.message || String(error)
          }
        };
      }
    }
  }
};
