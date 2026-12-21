const ADAPTER_ID = 'howtoplay-ro-romanian-board-game-pri-4ae92309';
const SEARCH_SOURCE = 'howtoplay_search_games';
const GAME_SOURCE = 'howtoplay_get_game';
const KEY_FIELDS = ['id', 'gameId', 'game_id', 'bggId', 'bgg_id', 'slug'];
const LIST_FIELDS = ['results', 'games', 'items'];
const PRICE_FIELDS = [
  'prices', 'offers', 'stores', 'priceHistory', 'price_history', 'history',
  'currentPrice', 'bestPrice', 'lowestPrice', 'price', 'currency',
  'updatedAt', 'updated_at', 'lastUpdated', 'last_updated'
];

function err(message, code = 'OBJECT_UPSTREAM') {
  return Object.assign(new Error(message), { code });
}

function isObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function ref(type, key) {
  return `${ADAPTER_ID}@${type}=${encodeURIComponent(String(key))}`;
}

function textFrom(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  const part = content.find((item) => item && item.type === 'text' && typeof item.text === 'string');
  return part ? part.text : '';
}

function isAuthMessage(message) {
  return /unauthor|auth(?:entication|orization)?|forbidden|401|403|login|token|api ?key/i.test(message);
}

function isAuthError(error, message) {
  return isAuthMessage(`${message} ${error?.code ?? ''}`);
}

function payload(result) {
  if (!result) throw err('上游未返回结果');
  if (result.isError) {
    const message = textFrom(result) || '上游工具返回错误';
    throw err(message, isAuthMessage(message) ? 'OBJECT_AUTH_REQUIRED' : 'OBJECT_UPSTREAM');
  }
  const structured = result.structuredContent;
  if (isObject(structured)) return structured;
  const text = textFrom(result);
  if (!text) throw err('上游响应为空');
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw err('上游响应不是 JSON');
  }
  if (!parsed || typeof parsed !== 'object') throw err('上游响应格式异常');
  return parsed;
}

function corePayload(data) {
  if (isObject(data) && isObject(data.data) && Object.keys(data).length === 1) return data.data;
  return data;
}

function nonEmptyString(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : '';
}

function nameOf(obj) {
  if (!isObject(obj)) return '';
  const nested = isObject(obj.game) ? obj.game : obj;
  for (const field of ['name', 'title', 'nume']) {
    const value = nonEmptyString(nested[field]);
    if (value) return value;
  }
  return '';
}

function pickKey(obj) {
  if (!isObject(obj)) return null;
  for (const field of KEY_FIELDS) {
    const value = obj[field];
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return null;
}

function listFrom(value) {
  if (Array.isArray(value)) return value;
  if (!isObject(value)) return null;
  for (const field of LIST_FIELDS) {
    if (Array.isArray(value[field])) return value[field];
  }
  return value.data !== undefined ? listFrom(value.data) : null;
}

function scalar(value) {
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return '';
}

function amountOf(price) {
  if (typeof price === 'number' && Number.isFinite(price)) return price;
  if (!isObject(price)) return null;
  const amount = price.amount ?? price.value ?? price.price;
  return typeof amount === 'number' && Number.isFinite(amount) ? amount : null;
}

function priceLabel(price, currency) {
  const amount = amountOf(price);
  if (amount === null) return '';
  const unit = (isObject(price) && scalar(price.currency)) || scalar(currency) || 'RON';
  return `${unit} ${amount}`;
}

function rowText(row, key) {
  const name = nameOf(row) || key;
  const year = scalar(row.year ?? row.releaseYear ?? row.release_year);
  const price = priceLabel(row.lowestPrice ?? row.bestPrice ?? row.minPrice ?? row.price, row.currency);
  return [name, year, price].filter(Boolean).join(' · ').replace(/\s+/g, ' ');
}

function rowToResult(row) {
  if (!isObject(row)) return null;
  const key = pickKey(row);
  if (!key) return null;
  return { ref: ref('game', key), text: rowText(row, key) };
}

function limitOf(value, fallback = 10) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return fallback;
  return Math.min(Math.trunc(number), 20);
}

function keyFromAddress(encoded) {
  if (!encoded) throw err('缺少对象 ID', 'OBJECT_INVALID_REF');
  let key;
  try {
    key = decodeURIComponent(encoded);
  } catch {
    throw err('对象 ID 编码无效', 'OBJECT_INVALID_REF');
  }
  if (!key || key.length > 200 || /[\s&=]/.test(key)) throw err('对象 ID 无效', 'OBJECT_INVALID_REF');
  return key;
}

function gameArgs(key) {
  return { id: /^\d+$/.test(key) ? Number(key) : key };
}

function errorMessage(error, fallback) {
  return error && typeof error.message === 'string' && error.message.trim() ? error.message : fallback;
}

async function callTool(ctx, source, args) {
  let result;
  try {
    result = await ctx.mcp.call(source, args);
  } catch (error) {
    const message = errorMessage(error, '上游调用失败');
    throw err(message, isAuthError(error, message) ? 'OBJECT_AUTH_REQUIRED' : 'OBJECT_UPSTREAM');
  }
  return payload(result);
}

function priceSource(data) {
  if (isObject(data) && isObject(data.data)) return data.data;
  return data;
}

function copyPriceFields(source, out) {
  if (!isObject(source)) return;
  for (const field of PRICE_FIELDS) {
    if (out[field] === undefined && source[field] !== undefined) out[field] = source[field];
  }
}

function pricePayload(data) {
  const source = priceSource(data);
  const out = {};
  copyPriceFields(source, out);
  if (isObject(source)) copyPriceFields(source.game, out);
  if (Object.keys(out).length === 0) throw err('该游戏暂无价格数据', 'OBJECT_NOT_FOUND');
  return out;
}

async function search(query, options, ctx) {
  const started = Date.now();
  try {
    const text = String(query ?? '').trim();
    if (!text) {
      return { ok: false, latencyMs: Date.now() - started, error: { kind: 'api', message: '查询词不能为空' } };
    }
    const limit = limitOf(options?.recallLimit);
    const data = await callTool(ctx, SEARCH_SOURCE, { query: text, limit });
    const rows = listFrom(data);
    if (!rows) throw err('上游搜索结果格式无法识别');
    const results = rows.map(rowToResult).filter(Boolean).slice(0, limit);
    return { ok: true, latencyMs: Date.now() - started, results };
  } catch (error) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      error: { kind: 'api', message: errorMessage(error, '搜索失败') }
    };
  }
}

export const engine = {
  id: `gateway.search:${ADAPTER_ID}`,
  group: 'gateway.search',
  name: 'howtoplay',
  displayName: 'howtoplay 桌游搜索',
  capabilities: () => [
    { category: 'general', requiresQuery: true, examples: ['Catan', 'Azul', 'Wingspan'] }
  ],
  runtime: { kind: 'search', search }
};

export async function resolve(address, options, ctx) {
  const match = /^(game|price)=([^\s&=]+)$/.exec(String(address ?? ''));
  if (!match) throw err('未知对象地址', 'OBJECT_INVALID_REF');
  const type = match[1];
  const key = keyFromAddress(match[2]);
  const raw = corePayload(await callTool(ctx, GAME_SOURCE, gameArgs(key)));
  if (!isObject(raw)) throw err('上游游戏数据格式异常');
  const name = nameOf(raw) || key;
  if (type === 'game') {
    return {
      type: 'game',
      data: raw,
      links: { price: { ref: ref('price', key), text: `${name} 的价格` } }
    };
  }
  return {
    type: 'price',
    data: pricePayload(raw),
    links: { game: { ref: ref('game', key), text: name } }
  };
}
