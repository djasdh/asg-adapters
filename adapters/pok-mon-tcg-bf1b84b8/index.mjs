const ADAPTER = 'pok-mon-tcg-bf1b84b8';
const CARD_RE = /^card=([^@\s]+)$/;
const PRICE_RE = /^price=([^@\s]+)$/;

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function extractText(result) {
  const content = result && Array.isArray(result.content) ? result.content : [];
  return content
    .map((part) => (part && part.type === 'text' && typeof part.text === 'string' ? part.text : ''))
    .filter((text) => text !== '')
    .join('\n');
}

function classifyError(text) {
  if (/PTCG_API_KEY is not set|MISSING_API_KEY|INVALID_API_KEY|UNAUTHORIZED|AUTH_REQUIRED|HTTP_401|HTTP_403/i.test(text)) {
    return 'OBJECT_AUTH_REQUIRED';
  }
  if (/NOT_FOUND|HTTP_404|not found/i.test(text)) return 'OBJECT_NOT_FOUND';
  return 'UPSTREAM_ERROR';
}

function upstreamError(result) {
  const text = extractText(result) || '上游工具返回错误';
  return fail(classifyError(text), text);
}

function parsePayload(result) {
  if (result && result.structuredContent && typeof result.structuredContent === 'object') {
    return result.structuredContent;
  }
  const text = extractText(result).trim();
  if (text !== '') {
    try {
      const parsed = JSON.parse(text);
      if (parsed && typeof parsed === 'object') return parsed;
    } catch {
      // 不是 JSON 文本，继续走统一错误。
    }
  }
  throw fail('UPSTREAM_INVALID_RESPONSE', '上游返回的数据不是可解析的对象');
}

async function callTool(ctx, name, args) {
  const result = await ctx.mcp.call(name, args);
  if (!result || result.isError) throw upstreamError(result ?? { content: [] });
  return parsePayload(result);
}

function decodeId(raw) {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function displayCardId(card) {
  return `${ADAPTER}@card=${encodeURIComponent(card.id)}`;
}

function displayPriceId(card) {
  return `${ADAPTER}@price=${encodeURIComponent(card.id)}`;
}

async function fetchCard(ctx, id) {
  const payload = await callTool(ctx, 'ptcg_get_cards', { ids: [id] });
  if (!Array.isArray(payload.cards)) {
    throw fail('UPSTREAM_INVALID_RESPONSE', '卡牌读取结果缺少 cards 数组');
  }
  const wanted = id.toLowerCase();
  const card = payload.cards.find((item) => {
    if (!item || typeof item.id !== 'string') return false;
    return item.id.toLowerCase() === wanted ||
      (typeof item.legacy_id === 'string' && item.legacy_id.toLowerCase() === wanted);
  });
  if (!card) throw fail('OBJECT_NOT_FOUND', `未找到卡牌：${id}`);
  return card;
}

async function resolveCard(address, ctx) {
  const match = CARD_RE.exec(address);
  if (!match) throw fail('OBJECT_INVALID_REF', '卡牌地址格式无效');
  const card = await fetchCard(ctx, decodeId(match[1]));
  return {
    type: 'card',
    data: card,
    links: {
      prices: {
        ref: displayPriceId(card),
        text: `${card.name} 的价格观察`
      }
    }
  };
}

async function resolvePrice(address, ctx) {
  const match = PRICE_RE.exec(address);
  if (!match) throw fail('OBJECT_INVALID_REF', '价格地址格式无效');
  const payload = await callTool(ctx, 'ptcg_get_card_prices', { id: decodeId(match[1]) });
  if (!payload.card || typeof payload.card.id !== 'string' || !Array.isArray(payload.prices)) {
    throw fail('UPSTREAM_INVALID_RESPONSE', '价格读取结果缺少 card 或 prices');
  }
  const data = { card: payload.card, prices: payload.prices };
  if (payload.withheld !== undefined) data.withheld = payload.withheld;
  return {
    type: 'price',
    data,
    links: {
      card: {
        ref: displayCardId(payload.card),
        text: payload.card.name
      }
    }
  };
}

async function resolveReference(ctx) {
  const payload = await callTool(ctx, 'ptcg_get_reference', {});
  const data = payload.reference && typeof payload.reference === 'object'
    ? payload.reference
    : payload.data && typeof payload.data === 'object'
      ? payload.data
      : payload;
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw fail('UPSTREAM_INVALID_RESPONSE', '词表读取结果不是对象');
  }
  return { type: 'reference', data };
}

export async function resolve(address, _options, ctx) {
  let local = String(address ?? '');
  const prefix = `${ADAPTER}@`;
  if (local.startsWith(prefix)) local = local.slice(prefix.length);
  if (CARD_RE.test(local)) return resolveCard(local, ctx);
  if (PRICE_RE.test(local)) return resolvePrice(local, ctx);
  if (local === 'reference=all') return resolveReference(ctx);
  throw fail('OBJECT_INVALID_REF', '未知的对象地址');
}

function normalizeLimit(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return 20;
  return Math.max(1, Math.min(50, Math.trunc(number)));
}

function isValidCard(row) {
  return row && typeof row.id === 'string' && row.id !== '' && typeof row.name === 'string' && row.name !== '';
}

function searchResultFor(card) {
  const title = card.name.replace(/\s+/g, ' ');
  const details = [
    `ID ${card.id}`,
    card.set_name || card.set_code,
    card.rarity,
    card.print_region,
    card.index_eur === null || card.index_eur === undefined ? 'EUR 指数 —' : `EUR 指数 ${card.index_eur}`
  ].filter((value) => value !== undefined && value !== null && value !== '').join(' | ');
  return {
    ref: displayCardId(card),
    text: `${title} (${details})`
  };
}

function errorMessage(error) {
  const message = error instanceof Error ? error.message : String(error);
  return message.replace(/\s+/g, ' ').trim().slice(0, 500);
}

export const engine = {
  id: 'gateway.search:pokemon-tcg',
  group: 'gateway.search',
  name: 'pokemon-tcg',
  displayName: '宝可梦卡牌',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['Charizard', 'Pikachu']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const name = String(query ?? '').trim();
        if (name === '') throw fail('INVALID_QUERY', '查询不能为空');
        const payload = await callTool(ctx, 'ptcg_search_cards', {
          name,
          limit: normalizeLimit(options && options.recallLimit)
        });
        if (!Array.isArray(payload.cards)) {
          throw fail('UPSTREAM_INVALID_RESPONSE', '搜索返回结果缺少 cards 数组');
        }
        const results = payload.cards.filter(isValidCard).map(searchResultFor);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: errorMessage(error) }
        };
      }
    }
  }
};
