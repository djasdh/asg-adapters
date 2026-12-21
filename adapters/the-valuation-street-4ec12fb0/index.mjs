const SHEET_REF = /^sheet=(.+)$/;
const TICKER = /^[A-Za-z][A-Za-z0-9.\-]{0,14}$/;

function fail(message, code) {
  throw Object.assign(new Error(message), { code });
}

function resultText(result) {
  const blocks = Array.isArray(result && result.content) ? result.content : [];
  return blocks
    .filter((block) => block && block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('\n')
    .trim();
}

function classify(message) {
  if (/401|403|unauthori[sz]ed|oauth|access token|login|authentication/i.test(message)) {
    return 'OBJECT_AUTH_REQUIRED';
  }
  if (/404|not found|no data|unknown|invalid ticker|unrecognized/i.test(message)) {
    return 'OBJECT_NOT_FOUND';
  }
  return 'OBJECT_UNAVAILABLE';
}

function extractData(result) {
  const direct = result && result.structuredContent;
  if (direct && typeof direct === 'object' && !Array.isArray(direct)) {
    if (Object.keys(direct).length === 0) fail('上游返回空对象', 'OBJECT_NOT_FOUND');
    return direct;
  }
  const text = resultText(result);
  if (!text) fail('上游未返回可解析内容', 'OBJECT_UNAVAILABLE');
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    fail('上游返回内容不是 JSON', 'OBJECT_UNAVAILABLE');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    fail('上游返回内容不是对象', 'OBJECT_UNAVAILABLE');
  }
  if (Object.keys(parsed).length === 0) fail('上游返回空对象', 'OBJECT_NOT_FOUND');
  return parsed;
}

export async function resolve(address, _options, ctx) {
  const match = SHEET_REF.exec(address);
  if (!match) fail('未知的对象地址，仅支持 sheet=<ticker>', 'OBJECT_INVALID_REF');
  const raw = match[1].trim();
  if (!TICKER.test(raw)) fail('无效的股票代码', 'OBJECT_INVALID_REF');
  const ticker = raw.toUpperCase();
  const result = await ctx.mcp.call('get_street_sheet', { ticker });
  if (!result) fail('上游未返回结果', 'OBJECT_UNAVAILABLE');
  if (result.isError) {
    const message = resultText(result) || '上游工具返回错误';
    fail(`Street Sheet 读取失败：${message}`, classify(message));
  }
  return { type: 'sheet', data: extractData(result) };
}
