const ADAPTER_ID = 'clearsync-deterministic-csv-normaliz-a8924a55';
const REF_PREFIX = `${ADAPTER_ID}@`;

const SNAPSHOT_CONTAINER_KEYS = [
  'items',
  'records',
  'catalog',
  'products',
  'rows',
  'snapshotItems',
  'data',
];

const SKU_KEYS = ['normalizedKey', 'sku', 'SKU', 'key'];

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function decodePart(raw) {
  try {
    const value = decodeURIComponent(raw);
    if (value) return value;
  } catch {
    // 交由下方统一抛出地址错误
  }
  throw fail('OBJECT_INVALID_REF', 'ClearSync 地址包含无效的编码片段');
}

function parseRef(address) {
  const match = /^(schema|product)=(.+)$/.exec(String(address));
  if (!match) {
    throw fail('OBJECT_INVALID_REF', '未知的 ClearSync 地址');
  }

  if (match[1] === 'schema') {
    return { type: 'schema', profileId: decodePart(match[2]) };
  }

  const slash = match[2].indexOf('/');
  if (slash <= 0 || slash === match[2].length - 1) {
    throw fail('OBJECT_INVALID_REF', '商品地址必须为 product=<snapshotId>/<sku>');
  }

  return {
    type: 'product',
    snapshotId: decodePart(match[2].slice(0, slash)),
    sku: decodePart(match[2].slice(slash + 1)),
  };
}

function contentText(result) {
  const content = result?.content;
  if (!Array.isArray(content)) return '';

  let text = '';
  for (const part of content) {
    if (part?.type === 'text' && typeof part.text === 'string') {
      text += `${part.text}\n`;
    }
  }
  return text.trim();
}

function parseTextPayload(text) {
  try {
    return JSON.parse(text);
  } catch {
    throw fail('UPSTREAM_ERROR', 'ClearSync 返回了无法解析的响应');
  }
}

function parsePayload(result) {
  if (result?.structuredContent && typeof result.structuredContent === 'object') {
    return result.structuredContent;
  }

  const text = contentText(result);
  if (!text) {
    throw fail('UPSTREAM_ERROR', 'ClearSync 未返回可用数据');
  }
  return parseTextPayload(text);
}

function mapToolError(error) {
  let message = '';
  if (error && typeof error.message === 'string') message = error.message;
  else if (error) message = String(error);

  if (/not[ _-]?found|no such|not exist|unknown|404|不存在|未找到/i.test(message)) {
    return fail('OBJECT_NOT_FOUND', 'ClearSync 中未找到该对象');
  }
  if (/workspace|unauthor|forbidden|invalid.*(?:key|token)|401|403|工作区|鉴权|私密/i.test(message)) {
    return fail('OBJECT_AUTH_REQUIRED', 'ClearSync 需要有效的私有工作区标识或授权');
  }
  if (message) {
    return fail('UPSTREAM_ERROR', `ClearSync 读取失败：${message.slice(0, 200)}`);
  }
  return fail('UPSTREAM_ERROR', 'ClearSync 读取失败');
}

async function callTool(ctx, name, args) {
  let result;
  try {
    result = await ctx.mcp.call(name, args);
  } catch (error) {
    throw mapToolError(error);
  }

  if (result?.isError) {
    throw mapToolError(contentText(result) || 'ClearSync tool error');
  }
  if (!result) {
    throw fail('UPSTREAM_ERROR', 'ClearSync 未返回工具结果');
  }
  return parsePayload(result);
}

function unwrap(value, key) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  if (Object.prototype.hasOwnProperty.call(value, key)) return value[key];
  return value;
}

function asEntryList(value) {
  if (Array.isArray(value)) return value;
  if (!value || typeof value !== 'object') return [];
  return Object.values(value);
}

function snapshotEntries(snapshot) {
  if (Array.isArray(snapshot)) return snapshot;
  if (!snapshot || typeof snapshot !== 'object') return [];

  for (const key of SNAPSHOT_CONTAINER_KEYS) {
    const entries = asEntryList(snapshot[key]);
    if (entries.length > 0) return entries;
  }
  return [];
}

function itemSku(item) {
  if (!item || typeof item !== 'object') return null;

  const record = item.record && typeof item.record === 'object' ? item.record : item;
  const values = [
    ...SKU_KEYS.map((key) => item[key]),
    record.sku,
    record.SKU,
    record.skuCode,
    record.sku_code,
  ];

  for (const value of values) {
    if (typeof value === 'string' && value) return value;
  }
  return null;
}

function findEntry(snapshot, sku) {
  const entries = snapshotEntries(snapshot);
  for (const entry of entries) {
    if (itemSku(entry) === sku) return entry;
  }

  const wanted = sku.toLowerCase();
  for (const entry of entries) {
    const key = itemSku(entry);
    if (typeof key === 'string' && key.toLowerCase() === wanted) return entry;
  }
  return null;
}

async function resolveSchema(profileId, ctx) {
  const raw = await callTool(ctx, 'get_profile', { profileId });
  const profile = unwrap(raw, 'profile');

  if (!profile || typeof profile !== 'object' || Array.isArray(profile)) {
    throw fail('OBJECT_NOT_FOUND', 'ClearSync 中未找到该规范化档案');
  }
  return { type: 'schema', data: profile };
}

async function resolveProduct(snapshotId, sku, ctx) {
  const raw = await callTool(ctx, 'get_snapshot', { snapshotId });
  const snapshot = unwrap(raw, 'snapshot');
  const entry = findEntry(snapshot, sku);

  if (!entry) {
    throw fail('OBJECT_NOT_FOUND', 'ClearSync 快照中未找到该 SKU 对应的商品');
  }
  return { type: 'product', data: entry };
}

export async function resolve(address, { signal, version }, ctx) {
  const parsed = parseRef(address);
  if (parsed.type === 'schema') {
    return resolveSchema(parsed.profileId, ctx);
  }
  return resolveProduct(parsed.snapshotId, parsed.sku, ctx);
}
