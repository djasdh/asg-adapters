const TICKER_RE = /^[A-Za-z0-9][A-Za-z0-9.-]{0,15}$/;
const AUTH_RE = /(401|403|unauthori[sz]ed|forbidden|invalid api key|api key|bearer|credential|token)/i;
const NOT_FOUND_RE = /(not found|no data|no results|unknown company|no earnings)/i;

function invalidRef(message = '未知或格式错误的地址') {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function decodePart(raw) {
  try {
    return decodeURIComponent(raw).trim();
  } catch {
    throw invalidRef('地址中的编码无效');
  }
}

function extractText(result) {
  if (!Array.isArray(result?.content)) return '';
  return result.content
    .filter((part) => part && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
}

function failFromTool(result) {
  const message = extractText(result) || '上游财报工具调用失败';
  const error = new Error(message.slice(0, 400));
  if (AUTH_RE.test(message)) error.code = 'OBJECT_AUTH_REQUIRED';
  else if (NOT_FOUND_RE.test(message)) error.code = 'OBJECT_NOT_FOUND';
  throw error;
}

function parsePayload(result) {
  if (result?.structuredContent != null) return result.structuredContent;
  const text = extractText(result);
  if (!text) throw new Error('上游返回空响应');
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('上游响应不是合法 JSON');
  }
}

function shapeData(payload) {
  if (payload == null) {
    throw Object.assign(new Error('上游未返回该对象'), { code: 'OBJECT_NOT_FOUND' });
  }
  if (Array.isArray(payload)) return { items: payload };
  if (typeof payload === 'object') return payload;
  return { value: payload };
}

async function callTool(ctx, tool, args) {
  const result = await ctx.mcp.call(tool, args);
  if (result?.isError) failFromTool(result);
  return shapeData(parsePayload(result));
}

function requireTicker(raw) {
  const ticker = decodePart(raw);
  if (!TICKER_RE.test(ticker)) throw invalidRef('公司地址需要合法股票代码');
  return ticker;
}

function requireTopic(raw, label) {
  const text = decodePart(raw);
  if (!text || text.length > 300) throw invalidRef(`${label}长度无效`);
  return text;
}

async function resolveCompany(raw, ctx) {
  const ticker = requireTicker(raw);
  const data = await callTool(ctx, 'fodda_company_earnings', { company: ticker });
  return { type: 'company', data };
}

async function resolveEarnings(raw, ctx) {
  const query = requireTopic(raw, '财报问题');
  const data = await callTool(ctx, 'fodda_earnings_intelligence', { query });
  return { type: 'earnings', data };
}

async function resolveTrend(raw, ctx) {
  const topic = requireTopic(raw, '趋势主题');
  const data = await callTool(ctx, 'fodda_validated_trends', { query: topic });
  return { type: 'trend', data };
}

export async function resolve(address, _options, ctx) {
  if (typeof address !== 'string') throw invalidRef();
  const eq = address.indexOf('=');
  if (eq <= 0 || eq === address.length - 1) throw invalidRef();
  const type = address.slice(0, eq);
  const raw = address.slice(eq + 1);
  if (type === 'company') return resolveCompany(raw, ctx);
  if (type === 'earnings') return resolveEarnings(raw, ctx);
  if (type === 'trend') return resolveTrend(raw, ctx);
  throw invalidRef();
}
