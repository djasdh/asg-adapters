const ADAPTER = 'juegos-de-oferta-precios-de-juegos-64761f96';
const MARKETS = new Set([
  'es', 'mx', 'ar', 'bo', 'cl', 'co', 'cr', 'ec', 'sv', 'gt', 'hn', 'ni',
  'pa', 'py', 'pe', 'pr', 'do', 'uy', 've'
]);
const SLUG = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const GAME_ADDR = /^game=([A-Za-z0-9][A-Za-z0-9._-]*)$/;
const PRICE_ADDR = /^price=([a-z]{2}):([A-Za-z0-9][A-Za-z0-9._-]*)$/;
const STORE_ADDR = /^store=([A-Za-z0-9][A-Za-z0-9._-]*)$/;

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function invalidRef() {
  return fail('OBJECT_INVALID_REF', '未知对象地址');
}

function isObj(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isNil(value) {
  return value === undefined || value === null;
}

function safeSlug(value) {
  return typeof value === 'string' && SLUG.test(value);
}

function first(...values) {
  for (const value of values) {
    if (value !== undefined && value !== null && value !== '') return value;
  }
  return undefined;
}

function pickString(obj, keys) {
  if (!isObj(obj)) return undefined;
  for (const key of keys) {
    const value = obj[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return undefined;
}

function pickPrimitive(obj, keys) {
  if (!isObj(obj)) return undefined;
  for (const key of keys) {
    const value = obj[key];
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return undefined;
}

function findArray(value, keys) {
  if (Array.isArray(value)) return value;
  if (!isObj(value)) return undefined;
  for (const key of keys) {
    if (Array.isArray(value[key])) return value[key];
  }
  const inner = ['data', 'result', 'payload'].map((key) => value[key]).find(isObj);
  return inner ? findArray(inner, keys) : undefined;
}

function titleOf(obj) {
  if (!isObj(obj)) return undefined;
  return first(
    pickString(obj, ['title', 'name', 'game_title', 'gameTitle']),
    pickString(obj.game, ['title', 'name'])
  );
}

function gameSlug(obj) {
  return first(
    pickString(obj, ['slug', 'game_slug', 'gameSlug']),
    pickString(obj?.game, ['slug', 'game_slug', 'gameSlug'])
  );
}

function normalizeMarket(value, fallback) {
  if (typeof value !== 'string') return fallback;
  const market = value.trim().toLowerCase();
  return MARKETS.has(market) ? market : fallback;
}

function normalizeError(error) {
  if (typeof error?.code === 'string' && error.code.startsWith('OBJECT_')) return error;
  const message = String(error?.message || error || '上游调用失败')
    .replace(/\s+/g, ' ').trim().slice(0, 400);
  const low = message.toLowerCase();
  if (/not found|no encontrad|sin resultados|404/.test(low)) {
    return fail('OBJECT_NOT_FOUND', message);
  }
  if (/unauthor|forbidden|api key|401|403|auth/.test(low)) {
    return fail('OBJECT_AUTH_REQUIRED', message);
  }
  return fail('OBJECT_UPSTREAM_ERROR', message);
}

function resultMessage(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  const text = content
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join(' ')
    .trim();
  return text || '上游工具返回错误';
}

function parseTextResult(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  const text = content
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
  if (!text) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    throw fail('OBJECT_UPSTREAM_ERROR', '上游返回内容不是有效 JSON');
  }
}

async function invoke(ctx, name, args, signal) {
  if (signal) return ctx.mcp.call(name, args, { signal });
  return ctx.mcp.call(name, args);
}

async function callTool(name, args, ctx, signal) {
  let result;
  try {
    result = await invoke(ctx, name, args, signal);
  } catch (error) {
    throw normalizeError(error);
  }
  if (result?.isError) throw normalizeError(new Error(resultMessage(result)));
  let payload = result?.structuredContent;
  if (isNil(payload)) payload = parseTextResult(result);
  if (isNil(payload)) throw fail('OBJECT_UPSTREAM_ERROR', `${name} 返回空数据`);
  return payload;
}

function normalizePrices(payload, slug, fallbackMarket) {
  const source = isObj(payload) ? payload : {};
  const gameSource = isObj(source.game) ? source.game : source;
  const list = findArray(payload, ['offers', 'prices', 'results', 'items']) || [];
  const offers = list.filter(isObj);
  const game = {
    slug: first(
      pickString(gameSource, ['slug', 'game_slug', 'gameSlug']),
      pickString(source, ['game_slug', 'gameSlug']),
      slug
    ),
    title: first(titleOf(gameSource), titleOf(source), slug)
  };
  const rawMarket = first(
    pickString(source, ['market', 'market_code', 'marketCode']),
    pickString(offers[0], ['market'])
  );
  return {
    game,
    market: normalizeMarket(rawMarket, fallbackMarket),
    currency: first(
      pickString(source, ['currency']),
      pickString(offers[0], ['currency'])
    ) || '',
    offers,
    bestOffer: offers[0] || null
  };
}

function gameData(prices, payload) {
  const raw = isObj(payload?.game) ? payload.game : (isObj(payload) ? payload : {});
  const { offers, ...meta } = raw;
  return {
    ...meta,
    slug: prices.game.slug,
    title: prices.game.title,
    market: prices.market,
    currency: prices.currency,
    offerCount: prices.offers.length,
    bestOffer: prices.bestOffer
  };
}

function storeData(payload, slug) {
  const inner = unwrapStore(payload);
  if (!isObj(inner)) throw fail('OBJECT_NOT_FOUND', `未找到门店 ${slug}`);
  const sid = first(pickString(inner, ['slug', 'store_slug', 'storeSlug', 'id']), slug);
  if (!safeSlug(sid)) throw fail('OBJECT_NOT_FOUND', `未找到门店 ${slug}`);
  return { ...inner, slug: sid };
}

function unwrapStore(value) {
  if (!isObj(value)) return undefined;
  if (isObj(value.store)) return value.store;
  if (isObj(value.data)) return unwrapStore(value.data);
  return value;
}

function storeLink(offer) {
  if (!isObj(offer)) return undefined;
  const storeObj = isObj(offer.store) ? offer.store : undefined;
  const raw = first(
    pickString(offer, ['store_slug', 'storeSlug']),
    typeof offer.store === 'string' ? offer.store : undefined,
    pickString(storeObj, ['slug', 'id']),
    pickString(offer, ['store_id', 'storeId'])
  );
  if (!safeSlug(raw)) return undefined;
  const name = first(
    pickString(offer, ['store_name', 'storeName']),
    pickString(storeObj, ['name', 'title'])
  );
  const link = { ref: `${ADAPTER}@store=${raw}` };
  if (name) link.text = name;
  return link;
}

function priceRef(market, slug) {
  return `${ADAPTER}@price=${market}:${slug}`;
}

function hasGameMeta(payload) {
  return isObj(payload?.game) || Boolean(pickString(payload, ['title', 'name', 'slug']));
}

function parseAddress(address) {
  if (typeof address !== 'string') throw invalidRef();
  let match = GAME_ADDR.exec(address);
  if (match) return { type: 'game', slug: match[1] };
  match = PRICE_ADDR.exec(address);
  if (match && MARKETS.has(match[1])) {
    return { type: 'price', market: match[1], slug: match[2] };
  }
  match = STORE_ADDR.exec(address);
  if (match) return { type: 'store', slug: match[1] };
  throw invalidRef();
}

async function resolveGame(slug, ctx, signal) {
  const payload = await callTool('get_game_prices', { game: slug, market: 'es' }, ctx, signal);
  const prices = normalizePrices(payload, slug, 'es');
  if (!prices.offers.length && !hasGameMeta(payload)) {
    throw fail('OBJECT_NOT_FOUND', `未找到游戏 ${slug}`);
  }
  return {
    type: 'game',
    data: gameData(prices, payload),
    links: {
      price: {
        ref: priceRef(prices.market, prices.game.slug),
        text: `Precio en ${prices.market.toUpperCase()}`
      }
    }
  };
}

async function resolvePrice(market, slug, ctx, signal) {
  const payload = await callTool('get_game_prices', { game: slug, market }, ctx, signal);
  const prices = normalizePrices(payload, slug, market);
  if (!prices.offers.length) {
    throw fail('OBJECT_NOT_FOUND', `未找到 ${slug} 在 ${market} 的价格`);
  }
  const links = {
    game: {
      ref: `${ADAPTER}@game=${prices.game.slug}`,
      text: prices.game.title
    }
  };
  const store = storeLink(prices.bestOffer);
  if (store) links.store = store;
  return { type: 'price', data: prices, links };
}

async function resolveStore(slug, ctx, signal) {
  const payload = await callTool('get_store_info', { store: slug, market: 'es' }, ctx, signal);
  return { type: 'store', data: storeData(payload, slug) };
}

export async function resolve(address, { signal } = {}, ctx) {
  const target = parseAddress(address);
  if (target.type === 'game') return resolveGame(target.slug, ctx, signal);
  if (target.type === 'price') return resolvePrice(target.market, target.slug, ctx, signal);
  return resolveStore(target.slug, ctx, signal);
}

function compact(value) {
  return String(value).replace(/\s+/g, ' ').trim();
}

function nestedOffer(item) {
  return first(
    isObj(item?.best_offer) ? item.best_offer : undefined,
    isObj(item?.bestOffer) ? item.bestOffer : undefined,
    isObj(item?.best_price) ? item.best_price : undefined,
    isObj(item?.bestPrice) ? item.bestPrice : undefined
  );
}

function priceLine(item) {
  const offer = nestedOffer(item);
  const amount = first(
    pickPrimitive(item, ['final_price', 'finalPrice', 'best_price', 'bestPrice', 'price']),
    pickPrimitive(offer, ['final_price', 'finalPrice', 'price', 'amount'])
  );
  if (amount === undefined) return '';
  const currency = first(
    pickString(item, ['currency', 'moneda']),
    pickString(offer, ['currency', 'moneda'])
  );
  return typeof amount === 'number' && currency ? `${amount} ${currency}` : String(amount);
}

function resultText(item, slug) {
  const title = first(titleOf(item), slug);
  const price = priceLine(item);
  return compact(price ? `${title} — ${price}` : title);
}

function buildResults(payload, limit) {
  const list = findArray(payload, ['games', 'results', 'items', 'offers']) || [];
  const results = [];
  for (const item of list) {
    if (results.length >= limit) break;
    if (!isObj(item)) continue;
    const slug = gameSlug(item);
    if (slug && safeSlug(slug)) {
      results.push({ ref: `${ADAPTER}@game=${slug}`, text: resultText(item, slug) });
    }
  }
  return results;
}

function searchLimit(options) {
  const asked = Number(options?.recallLimit);
  if (!Number.isFinite(asked) || asked < 1) return 10;
  return Math.min(Math.floor(asked), 20);
}

export const engine = {
  id: 'gateway.search:juegos-de-oferta-precios-de-juegos-64761f96',
  group: 'gateway.search',
  name: ADAPTER,
  displayName: 'Juegos de Oferta: precios de juegos',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: ['Hades', 'Elden Ring']
  }],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      const q = typeof query === 'string' ? query.trim() : '';
      if (!q) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: '查询不能为空' }
        };
      }
      try {
        const limit = searchLimit(options);
        const payload = await callTool(
          'search_games',
          { query: q, market: 'es', limit },
          ctx,
          options?.signal
        );
        return {
          ok: true,
          latencyMs: Date.now() - started,
          results: buildResults(payload, limit)
        };
      } catch (error) {
        const normalized = normalizeError(error);
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: normalized.message }
        };
      }
    }
  }
};
