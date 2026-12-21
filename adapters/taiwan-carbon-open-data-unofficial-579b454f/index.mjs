const ADAPTER_ID = 'taiwan-carbon-open-data-unofficial-579b454f';
const SEARCH_SOURCE = 'tco_search_emission_factors';

function invalidRef() {
  return Object.assign(new Error('未知或無效的物件地址'), { code: 'OBJECT_INVALID_REF' });
}

function carbonRef(id) {
  return `${ADAPTER_ID}@carbon=${encodeURIComponent(id)}`;
}

function findText(content) {
  if (!Array.isArray(content)) return undefined;
  for (const block of content) {
    if (!block || block.type !== 'text') continue;
    if (typeof block.text === 'string') return block.text;
  }
  return undefined;
}

function decodeResult(r) {
  if (r.structuredContent !== undefined) return r.structuredContent;
  const text = findText(r.content);
  if (typeof text !== 'string') return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function extractError(data) {
  if (data && typeof data === 'object') return data.error;
  return undefined;
}

function upstreamError(err) {
  const obj = err && typeof err === 'object' ? err : {};
  const message = typeof obj.message === 'string' ? obj.message : '上游工具呼叫失敗';
  const code = typeof obj.code === 'string' ? obj.code : '';
  const error = new Error(message);
  if (/not[_\s-]?found|找不到/i.test(`${code} ${message}`)) error.code = 'OBJECT_NOT_FOUND';
  return error;
}

function parseResult(r) {
  if (!r) throw new Error('上游沒有回應');
  const data = decodeResult(r);
  if (r.isError) throw upstreamError(extractError(data));
  return data;
}

async function callUpstream(ctx, source, args) {
  const r = await ctx.mcp.call(source, args);
  const data = parseResult(r);
  if (data && typeof data === 'object' && data.ok === false) throw upstreamError(data.error);
  return data;
}

function decodeId(raw) {
  let id;
  try {
    id = decodeURIComponent(raw);
  } catch {
    throw invalidRef();
  }
  if (!id) throw invalidRef();
  return id;
}

function unwrapFactor(row) {
  if (!row || typeof row !== 'object') return null;
  if (row.factor && typeof row.factor === 'object') return row.factor;
  if (row.result && typeof row.result === 'object') return row.result;
  return row;
}

function requireParam(q, name) {
  const value = q.get(name);
  if (!value) throw invalidRef();
  return value;
}

function parseOptionalInt(q, name) {
  const raw = q.get(name);
  if (raw === null || raw === '') return undefined;
  const n = Number(raw);
  if (!Number.isInteger(n)) throw invalidRef();
  return n;
}

function parseJsonParam(raw) {
  try {
    const value = JSON.parse(raw);
    if (value === null || typeof value !== 'object') throw invalidRef();
    return value;
  } catch {
    throw invalidRef();
  }
}

function addOptionalEmissionFields(q, args) {
  const year = parseOptionalInt(q, 'year');
  const version = parseOptionalInt(q, 'factor_version');
  const context = q.get('optional_context');
  if (year !== undefined) args.year = year;
  if (version !== undefined) args.factor_version = version;
  if (context) args.optional_context = parseJsonParam(context);
}

function buildEmissionArgs(address) {
  const q = new URLSearchParams(address.slice('emission?'.length));
  const quantity = requireParam(q, 'quantity');
  const unit = requireParam(q, 'quantity_unit');
  const factorId = q.get('factor_id');
  const blendRaw = q.get('refrigerant_blend');
  if (!factorId && !blendRaw) throw invalidRef();
  const args = { quantity, quantity_unit: unit };
  if (factorId) args.factor_id = factorId;
  if (blendRaw) args.refrigerant_blend = parseJsonParam(blendRaw);
  addOptionalEmissionFields(q, args);
  return args;
}

function buildInventoryArgs(address) {
  const q = new URLSearchParams(address.slice('inventory?'.length));
  const year = Number(requireParam(q, 'inventory_year'));
  if (!Number.isInteger(year)) throw invalidRef();
  let items;
  try {
    items = JSON.parse(requireParam(q, 'items'));
  } catch {
    throw invalidRef();
  }
  if (!Array.isArray(items) || items.length === 0) throw invalidRef();
  return { inventory_year: year, items };
}

async function resolveCarbon(id, ctx) {
  if (!id) throw invalidRef();
  const data = await callUpstream(ctx, 'tco_get_emission_factor', { factor_id: id });
  const factor = unwrapFactor(data);
  if (!factor || typeof factor.id !== 'string') throw new Error('上游未回傳有效係數');
  return { type: 'carbon', data: factor };
}

async function resolveEmission(address, ctx) {
  const args = buildEmissionArgs(address);
  const data = await callUpstream(ctx, 'tco_calculate_emissions', args);
  if (!data || typeof data !== 'object') throw new Error('上游未回傳有效計算結果');
  if (args.factor_id) {
    return {
      type: 'emission',
      data,
      links: { factor: { ref: carbonRef(args.factor_id), text: '所使用的排放係數' } },
    };
  }
  return { type: 'emission', data };
}

async function resolveInventory(address, ctx) {
  const args = buildInventoryArgs(address);
  const data = await callUpstream(ctx, 'tco_build_inventory', args);
  if (!data || typeof data !== 'object') throw new Error('上游未回傳有效盤查清冊');
  return { type: 'inventory', data };
}

export async function resolve(address, _options, ctx) {
  if (typeof address !== 'string') throw invalidRef();
  if (address.startsWith('carbon=')) {
    return resolveCarbon(decodeId(address.slice('carbon='.length)), ctx);
  }
  if (address.startsWith('emission?')) return resolveEmission(address, ctx);
  if (address.startsWith('inventory?')) return resolveInventory(address, ctx);
  throw invalidRef();
}

function findArray(obj, keys) {
  if (!obj || typeof obj !== 'object') return null;
  for (const key of keys) {
    if (Array.isArray(obj[key])) return obj[key];
  }
  return null;
}

function extractRows(data) {
  if (Array.isArray(data)) return data;
  const keys = ['factors', 'results', 'items', 'candidates', 'rows'];
  const direct = findArray(data, keys);
  if (direct) return direct;
  if (!data || typeof data !== 'object') return [];
  const inner = findArray(data.data, keys) || findArray(data.result, keys);
  return inner || [];
}

function cleanText(parts) {
  const safe = parts.filter((x) => typeof x === 'string' && x.trim() !== '');
  return safe.join(' ').replace(/\s+/g, ' ').trim().slice(0, 500);
}

function componentText(components) {
  if (!Array.isArray(components)) return '';
  const parts = [];
  for (const c of components) {
    if (!c || typeof c !== 'object') continue;
    const gas = typeof c.gas === 'string' ? c.gas : '';
    const val = c.value == null ? '' : String(c.value);
    parts.push([gas, val].filter(Boolean).join(' '));
  }
  return parts.join(', ');
}

function factorValueText(f) {
  if (f.value != null) return String(f.value);
  return componentText(f.components);
}

function factorName(f) {
  if (typeof f.name === 'string' && f.name) return f.name;
  if (typeof f.name_en === 'string' && f.name_en) return f.name_en;
  return '碳排放係數';
}

function factorYear(f) {
  const year = f.reference_year ?? f.year;
  return year == null ? '' : `${year}年`;
}

function factorDenom(f) {
  return typeof f.denominator_unit === 'string' ? `/${f.denominator_unit}` : '';
}

function factorText(f) {
  return cleanText([factorName(f), factorValueText(f), factorYear(f), factorDenom(f)]);
}

function toSearchResult(row) {
  const record = unwrapFactor(row);
  if (!record) return null;
  const id = typeof record.id === 'string' ? record.id : record.factor_id;
  if (typeof id !== 'string' || !id) return null;
  return { ref: carbonRef(id), text: factorText(record) };
}

function recallLimit(options) {
  const requested = Number(options && options.recallLimit);
  if (!Number.isFinite(requested) || requested <= 0) return 10;
  return Math.min(Math.floor(requested), 50);
}

function errorMessage(err) {
  if (err && typeof err === 'object' && typeof err.message === 'string' && err.message) return err.message;
  return '上游工具呼叫失敗';
}

export const engine = {
  id: `gateway.search:${ADAPTER_ID}`,
  group: 'gateway.search',
  name: 'taiwan-carbon-open-data',
  displayName: '台灣碳排係數',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['電力 2025', '柴油', '自來水'],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const q = query == null ? '' : String(query).trim().slice(0, 100);
        if (!q) return { ok: true, latencyMs: Date.now() - started, results: [] };
        const limit = recallLimit(options);
        const data = await callUpstream(ctx, SEARCH_SOURCE, { query: q, limit });
        const results = extractRows(data).map(toSearchResult).filter(Boolean).slice(0, limit);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (err) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: errorMessage(err) },
        };
      }
    },
  },
};
