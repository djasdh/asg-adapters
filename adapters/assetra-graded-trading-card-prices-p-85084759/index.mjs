const ADAPTER_ID = 'assetra-graded-trading-card-prices-p-85084759';
const ENGINE_NAME = ADAPTER_ID;
const SEARCH_LIST_KEY = /^(results?|cards?|items?|hits?|matches?|data)$/i;
const AUTH_RE = /(401|403|unauthori[sz]ed|authentication|oauth|login|sign[ -]?in|access token|bearer)/i;
const NOT_FOUND_RE = /(404|not found|no such|unknown card|card not found)/i;

function refError(message) {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function upstreamError(message) {
  return Object.assign(new Error(message), { code: 'OBJECT_UPSTREAM' });
}

function classify(err, fallbackCode) {
  if (err && typeof err.code === 'string' && err.code.startsWith('OBJECT_')) return err;
  const raw = err && err.message ? String(err.message) : String(err);
  const message = raw.slice(0, 300) || '上游读取失败';
  const code = AUTH_RE.test(raw) ? 'OBJECT_AUTH_REQUIRED' : NOT_FOUND_RE.test(raw) ? 'OBJECT_NOT_FOUND' : fallbackCode;
  return Object.assign(new Error(message), { code });
}

function callTool(ctx, source, args, signal) {
  return signal ? ctx.mcp.call(source, args, { signal }) : ctx.mcp.call(source, args);
}

function errorText(result) {
  if (!Array.isArray(result?.content)) return '上游工具返回错误';
  const text = result.content
    .map((block) => (block && typeof block.text === 'string' ? block.text : ''))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
  return text ? text.slice(0, 300) : '上游工具返回错误';
}

function payload(result) {
  if (result && result.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }
  const block = Array.isArray(result?.content)
    ? result.content.find((item) => item && item.type === 'text' && typeof item.text === 'string')
    : null;
  if (!block) throw upstreamError('上游未返回可解析内容');
  try {
    return JSON.parse(block.text);
  } catch {
    throw upstreamError('上游文本内容不是有效 JSON');
  }
}

async function callForObject(ctx, source, args, signal, fallbackCode) {
  let result;
  try {
    result = await callTool(ctx, source, args, signal);
  } catch (err) {
    throw classify(err, fallbackCode);
  }
  if (result?.isError) throw classify(new Error(errorText(result)), fallbackCode);
  const data = payload(result);
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw upstreamError('上游返回的对象不是 JSON 对象');
  }
  return data;
}

async function readPrice(address, signal, ctx) {
  const match = /^price=(\d+)$/.exec(address);
  if (!match) throw refError('价格地址格式应为 price=<数字卡片ID>');
  return callForObject(ctx, 'assetra_get_card', { card: Number(match[1]) }, signal, 'OBJECT_UPSTREAM');
}

function readPortfolio(signal, ctx) {
  return callForObject(ctx, 'assetra_get_my_collection', {}, signal, 'OBJECT_UPSTREAM');
}

export async function resolve(address, options, ctx) {
  if (typeof address !== 'string') throw refError('对象地址必须是字符串');
  const signal = options && options.signal;
  if (/^price=/.test(address)) return { type: 'price', data: await readPrice(address, signal, ctx) };
  if (address === 'portfolio=me') return { type: 'portfolio', data: await readPortfolio(signal, ctx) };
  throw refError('未知对象地址');
}

function cardIdOf(card) {
  if (!card || typeof card !== 'object') return null;
  for (const key of ['id', 'card_id', 'cardId']) {
    const value = card[key];
    if (typeof value === 'number' && Number.isInteger(value) && value >= 0) return String(value);
    if (typeof value === 'string' && /^\d+$/.test(value)) return value;
  }
  return null;
}

function findCardList(value, depth = 0) {
  if (value == null || depth > 3) return null;
  if (Array.isArray(value)) return arrayToList(value, depth);
  if (typeof value !== 'object') return null;
  const entries = Object.entries(value).sort(
    (a, b) => Number(SEARCH_LIST_KEY.test(b[0])) - Number(SEARCH_LIST_KEY.test(a[0])),
  );
  for (const [, child] of entries) {
    const found = findCardList(child, depth + 1);
    if (found !== null) return found;
  }
  return null;
}

function arrayToList(items, depth) {
  const cards = items.filter(cardIdOf);
  if (cards.length > 0 || items.length === 0) return cards;
  if (depth >= 3) return null;
  for (const item of items) {
    const found = findCardList(item, depth + 1);
    if (found !== null) return found;
  }
  return null;
}

function pick(card, keys) {
  for (const key of keys) {
    const value = card[key];
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
    if (typeof value === 'string' && value.trim() !== '') return value.trim();
  }
  return '';
}

function oneLine(text) {
  const normalized = String(text).replace(/\s+/g, ' ').trim();
  return normalized.length > 400 ? `${normalized.slice(0, 397)}...` : normalized;
}

function summarize(card, id) {
  const name = pick(card, ['name', 'title', 'card_name', 'cardName']) || `卡片 ${id}`;
  const fields = [
    ['系列', pick(card, ['set_name', 'setName', 'set'])],
    ['编号', pick(card, ['number', 'card_number', 'cardNumber'])],
    ['年份', pick(card, ['year'])],
    ['版本', pick(card, ['variety', 'variant', 'printing'])],
    ['语言', pick(card, ['language', 'lang'])],
    ['成交数', pick(card, ['recorded_sales', 'sales_count', 'salesCount'])],
  ];
  const parts = [name];
  for (const [label, value] of fields) {
    if (value) parts.push(`${label}:${value}`);
  }
  return oneLine(parts.join(' | '));
}

function makeRef(id) {
  return `${ADAPTER_ID}@price=${id}`;
}

function toCandidate(card) {
  const id = cardIdOf(card);
  if (!id) return null;
  return { ref: makeRef(id), text: summarize(card, id) };
}

function limitOf(value) {
  const number = Number(value);
  if (!Number.isInteger(number) || number <= 0) return 10;
  return Math.min(number, 50);
}

function searchFail(started, message) {
  return {
    ok: false,
    latencyMs: Date.now() - started,
    error: { kind: 'api', message: String(message).slice(0, 300) || '搜索失败' },
  };
}

async function searchCards(query, options, ctx) {
  const started = Date.now();
  const q = typeof query === 'string' ? query.trim() : '';
  if (!q) return searchFail(started, '查询不能为空');
  if (options?.signal?.aborted) return searchFail(started, '搜索已取消');
  try {
    const result = await callTool(ctx, 'assetra_search_cards', { q }, options?.signal);
    if (result?.isError) return searchFail(started, errorText(result));
    const cards = findCardList(payload(result));
    if (cards === null) return searchFail(started, '上游搜索响应缺少卡片列表');
    const limit = limitOf(options?.recallLimit);
    return {
      ok: true,
      latencyMs: Date.now() - started,
      results: cards.map(toCandidate).filter(Boolean).slice(0, limit),
    };
  } catch (err) {
    return searchFail(started, err && err.message ? err.message : '搜索失败');
  }
}

export const engine = {
  id: `gateway.search:${ENGINE_NAME}`,
  group: 'gateway.search',
  name: ENGINE_NAME,
  displayName: 'Assetra 评级卡候选搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['Moonbreon', 'OP05-119 Luffy', 'Charizard PSA 10'],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      return searchCards(query, options, ctx);
    },
  },
};
