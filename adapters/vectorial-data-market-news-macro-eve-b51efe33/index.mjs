const LIST_KEYS = ['items', 'news', 'articles', 'events', 'results', 'data'];
const WRAPPER_KEYS = ['data', 'result', 'item', 'payload'];
const SYMBOL_RE = /^[A-Za-z][A-Za-z0-9.-]{0,9}$/;
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function invalid(message = '地址格式无效') {
  return fail('OBJECT_INVALID_REF', message);
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function contentText(result) {
  if (!Array.isArray(result?.content)) return '';
  return result.content
    .filter((part) => typeof part?.text === 'string')
    .map((part) => part.text)
    .join('\n');
}

function parsePayload(result) {
  if (!result || result.isError) {
    throw new Error(contentText(result).trim() || '上游读取失败');
  }
  if (result.structuredContent != null) return result.structuredContent;

  const text = contentText(result).trim();
  if (!text) throw new Error('上游未返回数据');
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('上游响应不是有效 JSON');
  }
}

async function callTool(ctx, name, args) {
  const result = await ctx.mcp.call(name, args);
  return parsePayload(result);
}

function unwrapRecord(payload) {
  let current = payload;
  for (let depth = 0; depth < 4; depth += 1) {
    if (!isRecord(current)) throw new Error('上游对象格式无效');
    const key = WRAPPER_KEYS.find((name) => isRecord(current[name]));
    if (!key) return current;
    current = current[key];
  }
  if (isRecord(current)) return current;
  throw new Error('上游对象格式无效');
}

function pickRecord(payload) {
  const record = unwrapRecord(payload);
  if (Object.keys(record).length === 0) throw new Error('上游对象为空');
  return record;
}

function listIn(value, depth) {
  if (Array.isArray(value)) return value;
  if (!isRecord(value) || depth > 4) return null;

  const direct = LIST_KEYS.map((key) => value[key]).find((candidate) =>
    Array.isArray(candidate),
  );
  if (direct) return direct;

  return (
    Object.values(value)
      .map((child) => listIn(child, depth + 1))
      .find(Boolean) || null
  );
}

function pickListed(payload) {
  const list = listIn(payload, 0);
  if (!list || list.length === 0) {
    throw fail('OBJECT_NOT_FOUND', '未找到对应记录');
  }
  const item = list[0];
  if (!isRecord(item)) throw new Error('上游列表项格式无效');
  return item;
}

function normalizeTicker(raw) {
  const ticker = raw.trim().toUpperCase();
  if (!SYMBOL_RE.test(ticker)) throw invalid('股票代码格式无效');
  return ticker;
}

function readId(raw) {
  const id = raw.trim();
  if (!ID_RE.test(id)) throw invalid('记录 ID 格式无效');
  if (/^\d+$/.test(id) && id.length <= 15) return Number(id);
  return id;
}

async function resolveNews(target, ctx) {
  if (target === 'latest') {
    return pickListed(await callTool(ctx, 'list_market_news', { limit: 1 }));
  }
  if (target.startsWith('ticker=')) {
    const ticker = normalizeTicker(target.slice(7));
    return pickListed(
      await callTool(ctx, 'list_market_news', { ticker, limit: 1 }),
    );
  }
  if (target.startsWith('id=')) {
    const id = readId(target.slice(3));
    return pickRecord(await callTool(ctx, 'get_market_news', { id }));
  }
  throw invalid('新闻地址应为 latest、ticker=代码 或 id=ID');
}

async function resolveEvent(target, ctx) {
  if (target === 'latest') {
    return pickListed(
      await callTool(ctx, 'list_economic_events', { limit: 1 }),
    );
  }
  if (target.startsWith('id=')) {
    const id = readId(target.slice(3));
    return pickRecord(await callTool(ctx, 'get_economic_event', { id }));
  }
  throw invalid('宏观事件地址应为 latest 或 id=ID');
}

async function resolveStock(target, ctx) {
  if (!target.startsWith('ticker=')) {
    throw invalid('股票地址应为 ticker=代码');
  }
  const ticker = normalizeTicker(target.slice(7));
  return pickRecord(await callTool(ctx, 'get_stock_research', { ticker }));
}

export async function resolve(address, _options, ctx) {
  const match = /^(news|event|stock)=(.+)$/.exec(address);
  if (!match) throw invalid();
  const type = match[1];
  const target = match[2];

  if (type === 'news') return { type, data: await resolveNews(target, ctx) };
  if (type === 'event') return { type, data: await resolveEvent(target, ctx) };
  return { type, data: await resolveStock(target, ctx) };
}
