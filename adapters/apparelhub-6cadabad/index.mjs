const ADAPTER_ID = 'apparelhub-6cadabad';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function fail(message, code) {
  const err = new Error(message);
  if (code) err.code = code;
  return err;
}

function invalidRef(message) {
  return fail(message, 'OBJECT_INVALID_REF');
}

function lowerTrim(value) {
  return String(value ?? '').trim().toLowerCase();
}

function cleanInline(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function pickString(obj, keys) {
  if (!isRecord(obj)) return undefined;
  for (const key of keys) {
    const value = obj[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return undefined;
}

function textOf(result) {
  const parts = Array.isArray(result?.content) ? result.content : [];
  return parts
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n');
}

function parseContent(result, emptyMessage) {
  if (result && result.structuredContent !== undefined) return result.structuredContent;
  const text = textOf(result);
  if (!text.trim()) throw fail(emptyMessage || '上游返回空内容', 'OBJECT_UPSTREAM');
  try {
    return JSON.parse(text);
  } catch {
    throw fail('上游返回的内容不是有效 JSON', 'OBJECT_UPSTREAM');
  }
}

function toolError(result) {
  let payload = null;
  try {
    payload = parseContent(result, '上游工具调用失败');
  } catch {
    payload = null;
  }
  const info = isRecord(payload) && isRecord(payload.error)
    ? payload.error
    : (isRecord(payload) ? payload : {});
  const code = String(info.code ?? '');
  const message = String(info.message ?? textOf(result) ?? '').trim() || '上游工具调用失败';
  const haystack = `${code} ${message}`.toLowerCase();
  if (/auth|unauthor|api.?key|credential|token|401/.test(haystack)) {
    return fail(message, 'OBJECT_AUTH_REQUIRED');
  }
  if (/not_found|not found|404|不存在/.test(haystack)) {
    return fail(message, 'OBJECT_NOT_FOUND');
  }
  return fail(message, 'OBJECT_UPSTREAM');
}

async function callTool(name, args, ctx) {
  let result;
  try {
    result = await ctx.mcp.call(name, args);
  } catch (err) {
    throw fail(`调用上游 ${name} 失败: ${err?.message ?? String(err)}`, 'OBJECT_UPSTREAM');
  }
  if (!isRecord(result)) {
    throw fail(`上游 ${name} 返回格式无效`, 'OBJECT_UPSTREAM');
  }
  if (result.isError) throw toolError(result);
  return parseContent(result, `上游 ${name} 返回空内容`);
}

function arrayFrom(payload, keys) {
  if (Array.isArray(payload)) return payload;
  if (!isRecord(payload)) return [];
  for (const key of keys) {
    if (Array.isArray(payload[key])) return payload[key];
  }
  if (isRecord(payload.data)) return arrayFrom(payload.data, keys);
  return [];
}

function safeDecode(raw, label) {
  try {
    const value = decodeURIComponent(raw);
    if (!value.trim()) throw new Error('empty');
    return value;
  } catch {
    throw invalidRef(`${label}的百分比编码无效`);
  }
}

function valueAfter(address, type) {
  if (typeof address !== 'string') throw invalidRef('对象地址必须是字符串');
  const prefix = `${type}=`;
  if (!address.startsWith(prefix)) throw invalidRef('未知对象地址');
  const value = address.slice(prefix.length);
  if (!value) throw invalidRef('对象标识不能为空');
  return value;
}

function uniqueOrThrow(items, label) {
  if (items.length === 0) throw fail(`${label}未找到`, 'OBJECT_NOT_FOUND');
  if (items.length > 1) {
    throw fail(`${label}匹配到 ${items.length} 个对象，地址不唯一`, 'OBJECT_AMBIGUOUS_REF');
  }
  return items[0];
}

function unwrapStoreRow(row) {
  return isRecord(row) && isRecord(row.store) ? row.store : row;
}

function isStoreNamed(row, nameKey) {
  const rec = unwrapStoreRow(row);
  return isRecord(rec) && lowerTrim(pickString(rec, ['name', 'store_name', 'title'])) === nameKey;
}

function storeMatches(payload, targetName) {
  const key = lowerTrim(targetName);
  const rows = arrayFrom(payload, ['stores', 'items', 'results']);
  return rows.filter((row) => isStoreNamed(row, key)).map(unwrapStoreRow);
}

function normalizeStore(entry) {
  if (!isRecord(entry)) throw fail('店铺记录不是对象', 'OBJECT_UPSTREAM');
  const id = pickString(entry, ['uuid', 'store_uuid', 'id']);
  const name = pickString(entry, ['name', 'store_name', 'title']);
  if (!id || !name) throw fail('店铺记录缺少 uuid 或名称', 'OBJECT_UPSTREAM');
  return { ...entry, uuid: id, store_uuid: id, name };
}

async function resolveStore(address, ctx) {
  const name = safeDecode(valueAfter(address, 'store'), '店铺名称');
  const payload = await callTool('list_my_stores', {}, ctx);
  const entry = uniqueOrThrow(storeMatches(payload, name), `店铺“${name}”`);
  return { type: 'store', data: normalizeStore(entry) };
}

function isProductRow(row) {
  return isRecord(row) && row.kind === 'product';
}

function productUuidFromRow(row) {
  return pickString(row, ['product_uuid', 'uuid', 'id']);
}

function productNameRows(payload, key) {
  const rows = arrayFrom(payload, ['rows', 'products', 'items']);
  return rows.filter((row) => isProductRow(row) && lowerTrim(row.name) === key);
}

async function findProductUuidByName(name, ctx) {
  const payload = await callTool('where_its_listed', { q: name, limit: 200, offset: 0 }, ctx);
  const rows = productNameRows(payload, lowerTrim(name));
  const ids = [...new Set(rows.map(productUuidFromRow).filter(Boolean))];
  return uniqueOrThrow(ids, `商品“${name}”`);
}

function unwrapProductData(payload) {
  if (!isRecord(payload) || payload.ok !== true) {
    throw fail('api_get 未成功返回', 'OBJECT_UPSTREAM');
  }
  const data = isRecord(payload.data) && isRecord(payload.data.product)
    ? payload.data.product
    : payload.data;
  if (!isRecord(data)) throw fail('商品响应不是对象', 'OBJECT_UPSTREAM');
  if (!pickString(data, ['uuid', 'id', 'product_uuid', 'name', 'title'])) {
    throw fail('商品响应缺少可用标识', 'OBJECT_UPSTREAM');
  }
  return data;
}

async function resolveProduct(address, ctx) {
  const value = safeDecode(valueAfter(address, 'product'), '商品标识');
  const uuid = UUID_RE.test(value) ? value : await findProductUuidByName(value, ctx);
  const payload = await callTool(
    'api_get',
    { path: `product/${encodeURIComponent(uuid)}` },
    ctx,
  );
  return { type: 'product', data: unwrapProductData(payload) };
}

function parseChannelValue(value) {
  const parts = value.split('/');
  if (parts.length < 2 || parts.length > 3) {
    throw invalidRef('渠道地址应为 店铺名/渠道名[/集成UUID]');
  }
  const storeName = safeDecode(parts[0], '店铺名称');
  const provider = safeDecode(parts[1], '销售渠道名称');
  const integrationUuid = parts[2] ? safeDecode(parts[2], '集成 UUID').trim() : undefined;
  return {
    storeName,
    provider,
    storeKey: lowerTrim(storeName),
    providerKey: lowerTrim(provider),
    integrationUuid,
  };
}

function storefrontMatches(sf, providerKey) {
  return isRecord(sf) && lowerTrim(sf.provider) === providerKey;
}

function addChannelMatch(sf, store, need, out) {
  if (!isRecord(store)) return;
  const storeName = pickString(store, ['name', 'store_name']);
  const integrationUuid = pickString(store, ['integration_uuid']);
  const storeUuid = pickString(store, ['store_uuid', 'uuid']);
  if (lowerTrim(storeName) !== need.storeKey || !integrationUuid || !storeUuid) return;
  if (need.integrationUuid
    && integrationUuid.toLowerCase() !== need.integrationUuid.toLowerCase()) return;
  out.push({
    store_name: storeName,
    store_uuid: storeUuid,
    integration_uuid: integrationUuid,
    workspace_uuid: pickString(store, ['workspace_uuid']),
    is_primary_for_shop: store.is_primary_for_shop === true,
    provider: pickString(sf, ['provider']) ?? '',
    storefront_key: pickString(sf, ['key']),
    shop_label: pickString(sf, ['shop_label']),
    shop_url: pickString(sf, ['shop_url']),
    admin_url: pickString(sf, ['admin_url']),
    storefront_listed: sf.listed,
  });
}

function dedupeMatches(list) {
  const seen = new Set();
  const out = [];
  for (const item of list) {
    const key = `${item.store_uuid}|${item.integration_uuid}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

function collectChannelMatches(matrix, need) {
  const out = [];
  const storefronts = arrayFrom(matrix, ['storefronts']);
  for (const sf of storefronts) {
    if (!storefrontMatches(sf, need.providerKey)) continue;
    const stores = Array.isArray(sf.stores) ? sf.stores : [];
    for (const store of stores) addChannelMatch(sf, store, need, out);
  }
  return dedupeMatches(out);
}

function buildChannelData(match, attrs) {
  const attributes = isRecord(attrs) ? attrs : {};
  return {
    store_uuid: match.store_uuid,
    store_name: match.store_name,
    workspace_uuid: match.workspace_uuid ?? null,
    integration_uuid: match.integration_uuid,
    provider: pickString(attributes, ['provider']) ?? match.provider,
    storefront: {
      key: match.storefront_key ?? null,
      shop_label: match.shop_label ?? null,
      shop_url: match.shop_url ?? null,
      admin_url: match.admin_url ?? null,
      listed: match.storefront_listed ?? null,
      is_primary_for_shop: match.is_primary_for_shop,
    },
    listing_attributes: attributes,
  };
}

async function resolveChannel(address, ctx) {
  const need = parseChannelValue(valueAfter(address, 'channel'));
  const matrix = await callTool('where_its_listed', { limit: 1, offset: 0 }, ctx);
  const matches = collectChannelMatches(matrix, need);
  const label = `店铺“${need.storeName}”的销售渠道“${need.provider}”`;
  const match = uniqueOrThrow(matches, label);
  const attrs = await callTool(
    'describe_listing_attributes',
    { store_uuid: match.store_uuid, integration_uuid: match.integration_uuid },
    ctx,
  );
  const data = buildChannelData(match, attrs);
  const storeLink = {
    ref: `${ADAPTER_ID}@store=${encodeURIComponent(match.store_name)}`,
    text: match.store_name,
  };
  return { type: 'channel', data, links: { store: storeLink } };
}

function rowStoreNames(row) {
  const stores = Array.isArray(row.stores) ? row.stores : [];
  const names = stores
    .map((item) => (isRecord(item) ? pickString(item, ['name', 'store_name']) : undefined))
    .filter(Boolean);
  return [...new Set(names)];
}

function rowText(row, uuid) {
  const name = cleanInline(row.name) || uuid;
  const stores = rowStoreNames(row);
  const whereText = stores.length
    ? `店铺：${stores.map(cleanInline).join('、')}`
    : '暂无店铺';
  const orderedText = row.ordered === true ? '已有订单' : '暂无订单';
  return cleanInline(`${name}｜ApparelHub 商品｜${whereText}｜${orderedText}`);
}

function addSearchResult(row, seen, results, recall) {
  const uuid = productUuidFromRow(row);
  if (!uuid || seen.has(uuid)) return false;
  seen.add(uuid);
  results.push({
    ref: `${ADAPTER_ID}@product=${encodeURIComponent(uuid)}`,
    text: rowText(row, uuid),
  });
  return results.length >= recall;
}

function searchRows(payload, recall) {
  const rows = arrayFrom(payload, ['rows']);
  const seen = new Set();
  const results = [];
  for (const row of rows) {
    if (!isProductRow(row)) continue;
    if (addSearchResult(row, seen, results, recall)) break;
  }
  return results;
}

function recallLimit(value) {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return 20;
  return Math.min(100, Math.max(1, Math.floor(num)));
}

export async function resolve(address, _options, ctx) {
  const typeMatch = /^([a-z]+)=/.exec(typeof address === 'string' ? address : '');
  if (!typeMatch) throw invalidRef('地址格式应为 type=value');
  const type = typeMatch[1];
  if (type === 'store') return resolveStore(address, ctx);
  if (type === 'product') return resolveProduct(address, ctx);
  if (type === 'channel') return resolveChannel(address, ctx);
  throw invalidRef(`未知对象类型 ${type}`);
}

export const engine = {
  id: 'gateway.search:apparelhub-6cadabad',
  group: 'gateway.search',
  name: 'apparelhub-6cadabad',
  displayName: 'ApparelHub 商品搜索',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: ['Classic Tee', 'hoodie', 't-shirt'],
  }],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      const failed = (message) => ({
        ok: false,
        latencyMs: Date.now() - started,
        error: { kind: 'api', message },
      });
      try {
        if (typeof query !== 'string' || !query.trim()) return failed('query 不能为空');
        const limit = recallLimit(options?.recallLimit);
        const fetchLimit = Math.min(200, Math.max(20, limit * 2));
        const payload = await callTool(
          'where_its_listed',
          { q: query.trim(), limit: fetchLimit, offset: 0 },
          ctx,
        );
        return {
          ok: true,
          latencyMs: Date.now() - started,
          results: searchRows(payload, limit),
        };
      } catch (err) {
        return failed(err?.message ?? String(err));
      }
    },
  },
};
