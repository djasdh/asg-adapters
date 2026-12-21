const ADAPTER_ID = 'inferindex-7da44f95';
const SOURCE = 'inferindex_7da44f95_cheapest';
const MAX_QUERY = 200;

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function decodePart(raw) {
  let value;
  try {
    value = decodeURIComponent(raw);
  } catch {
    throw fail('OBJECT_INVALID_REF', '地址中的编码无效');
  }
  if (!value || value.length > MAX_QUERY || /[\u0000-\u001f\u007f]/.test(value)) {
    throw fail('OBJECT_INVALID_REF', '地址包含非法或空白的标识');
  }
  return value;
}

function parseAddress(address) {
  if (address.startsWith('model=')) {
    return { kind: 'model', model: decodePart(address.slice(6)) };
  }
  const match = /^price=([^|]+)\|([^|]+)\|([^|]+)$/.exec(address);
  if (!match) throw fail('OBJECT_INVALID_REF', '未知的 InferIndex 地址');
  return {
    kind: 'price',
    model: decodePart(match[1]),
    provider: decodePart(match[2]),
    via: decodePart(match[3])
  };
}

function parseResult(result) {
  if (result && result.structuredContent != null) return result.structuredContent;
  const blocks = Array.isArray(result?.content) ? result.content : [];
  const textBlock = blocks.find((block) => block?.type === 'text' && typeof block.text === 'string');
  if (!textBlock) throw new Error('上游未返回可解析内容');
  try {
    return JSON.parse(textBlock.text);
  } catch {
    throw new Error('上游返回内容不是 JSON');
  }
}

function mapUpstreamError(result) {
  const blocks = Array.isArray(result?.content) ? result.content : [];
  const text = blocks.map((block) => block?.text || '').join(' ').replace(/\s+/g, ' ').trim();
  const detail = text || '上游读取失败';
  if (/401|unauthor|invalid.{0,8}key/i.test(text)) {
    return fail('OBJECT_AUTH_REQUIRED', `上游需要有效凭据：${detail}`);
  }
  if (/404|not found|unknown model|no model|no offer/i.test(text)) {
    return fail('OBJECT_NOT_FOUND', `未找到对应模型或报价：${detail}`);
  }
  return new Error(`上游读取失败：${detail}`);
}

async function fetchCheapest(model, ctx) {
  const result = await ctx.mcp.call(SOURCE, { model });
  if (result?.isError) throw mapUpstreamError(result);
  const data = parseResult(result);
  if (!isObject(data) || !isObject(data.model) || typeof data.model.id !== 'string' || !data.model.id) {
    throw fail('OBJECT_NOT_FOUND', '上游未返回有效模型信息');
  }
  return data;
}

function offerList(data) {
  const offers = Array.isArray(data.offers) ? data.offers : [];
  const valid = offers.filter((offer) => isObject(offer) && typeof offer.provider === 'string' && offer.provider);
  if (valid.length) return valid;
  if (isObject(data.cheapest) && typeof data.cheapest.provider === 'string' && data.cheapest.provider) {
    return [data.cheapest];
  }
  return [];
}

function modelRef(id) {
  return `model=${encodeURIComponent(id)}`;
}

function priceRef(modelId, offer) {
  const provider = encodeURIComponent(offer.provider);
  const via = encodeURIComponent(String(offer.via ?? 'direct'));
  return `price=${encodeURIComponent(modelId)}|${provider}|${via}`;
}

function findOffer(data, provider, via) {
  const hit = offerList(data).find((offer) => (
    offer.provider === provider && String(offer.via ?? 'direct') === via
  ));
  if (!hit) throw fail('OBJECT_NOT_FOUND', '该模型下没有匹配的供应商报价');
  return hit;
}

function offerLabel(offer) {
  return `$${offer.blended_per_1M ?? '?'}/${offer.currency || 'USD'} 混合价`;
}

function oneLine(text) {
  return String(text).replace(/\s+/g, ' ').trim();
}

function formatOffer(model, offer) {
  const title = oneLine(model.name || model.id);
  const route = oneLine([offer.provider, offer.via_name || offer.via || 'direct'].filter(Boolean).join(' via '));
  const parts = [`${title} · ${route}`];
  if (typeof offer.blended_per_1M === 'number') parts.push(`混合 $${offer.blended_per_1M}/M`);
  if (typeof offer.input_per_1M === 'number') parts.push(`输入 $${offer.input_per_1M}/M`);
  if (typeof offer.output_per_1M === 'number') parts.push(`输出 $${offer.output_per_1M}/M`);
  if (offer.currency) parts.push(offer.currency);
  if (offer.promo === true) parts.push('促销');
  return oneLine(parts.join(' · '));
}

function resolveModel(data) {
  const offers = offerList(data);
  const cheapest = isObject(data.cheapest) ? data.cheapest : (offers[0] ?? null);
  const model = {
    id: data.model.id,
    name: data.model.name || data.model.id,
    cheapest,
    offers,
    hidden_tiers: isObject(data.hidden_tiers) ? data.hidden_tiers : {},
    other_matches: Array.isArray(data.other_matches) ? data.other_matches : []
  };
  const output = { type: 'model', data: model };
  if (cheapest) {
    output.links = {
      cheapest: {
        ref: `${ADAPTER_ID}@${priceRef(model.id, cheapest)}`,
        text: `${model.name} · ${cheapest.provider} · ${offerLabel(cheapest)}`
      }
    };
  }
  return output;
}

function resolvePrice(address, data) {
  const offer = findOffer(data, address.provider, address.via);
  const model = { id: data.model.id, name: data.model.name || data.model.id };
  return {
    type: 'price',
    data: { ...offer, via: String(offer.via ?? 'direct'), model },
    links: {
      model: {
        ref: `${ADAPTER_ID}@${modelRef(model.id)}`,
        text: model.name
      }
    }
  };
}

export async function resolve(address, { signal, version }, ctx) {
  const parsed = parseAddress(address);
  const data = await fetchCheapest(parsed.model, ctx);
  return parsed.kind === 'model' ? resolveModel(data) : resolvePrice(parsed, data);
}

function searchLimit(options) {
  const value = Number(options?.recallLimit);
  return Number.isFinite(value) && value > 0 ? Math.min(Math.floor(value), 20) : 10;
}

export const engine = {
  id: 'gateway.search:inferindex-7da44f95',
  group: 'gateway.search',
  name: 'inferindex-7da44f95',
  displayName: 'InferIndex 模型比价',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: ['deepseek/deepseek-v3.2']
  }],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      const q = oneLine(query || '');
      if (!q) {
        return { ok: false, latencyMs: Date.now() - started, error: { kind: 'api', message: '查询不能为空' } };
      }
      try {
        const data = await fetchCheapest(q, ctx);
        const limit = searchLimit(options);
        const results = offerList(data).slice(0, limit).map((offer) => ({
          ref: `${ADAPTER_ID}@${priceRef(data.model.id, offer)}`,
          text: formatOffer(data.model, offer)
        }));
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: error?.message || '查询失败' }
        };
      }
    }
  }
};
