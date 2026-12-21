const ADAPTER = 'berthtime-cfe1e58e';
const ADDRESS_RE = /^(shipment|shipments)=([^\s]+)$/;

const VIEW_TOOLS = Object.freeze({
  all: 'list_shipments',
  arriving: 'list_arriving_shipments',
  delayed: 'list_delayed_shipments',
  shared: 'list_shared_shipments',
});

function fail(code, message) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function errorText(result) {
  const content = result && result.content;
  if (!Array.isArray(content)) return '';
  const parts = [];
  for (const part of content) {
    if (part && part.type === 'text' && typeof part.text === 'string') parts.push(part.text);
  }
  return parts.join('\n');
}

function throwUpstream(result, fallback) {
  const text = errorText(result).trim();
  const message = text || fallback || '上游工具返回错误';
  if (/unauthor|forbidden|invalid token|api key|sign in|login|\b401\b|\b403\b/i.test(message)) {
    throw fail('OBJECT_AUTH_REQUIRED', '需要有效的 BerthTime 登录或 API Key 才能读取该运单');
  }
  if (/not found|no such|\b404\b|不存在/i.test(message)) {
    throw fail('OBJECT_NOT_FOUND', '未找到对应的 BerthTime 运单');
  }
  throw fail(null, `BerthTime 读取失败：${message.slice(0, 300)}`);
}

function parseResult(result, fallback) {
  if (result && result.isError) throwUpstream(result, fallback);
  if (result && result.structuredContent !== undefined) return result.structuredContent;
  const text = errorText(result).trim();
  if (!text) throw fail(null, 'BerthTime 返回了空响应');
  try {
    return JSON.parse(text);
  } catch {
    throw fail(null, 'BerthTime 返回了无法解析的内容');
  }
}

async function callTool(ctx, tool, args, signal) {
  const result = await ctx.mcp.call(tool, args, { signal });
  return parseResult(result, `工具 ${tool} 调用失败`);
}

function pickList(value, depth = 0) {
  if (Array.isArray(value)) return value;
  if (!value || typeof value !== 'object' || depth > 2) return null;
  for (const key of ['shipments', 'items', 'results', 'data', 'records']) {
    if (Object.hasOwn(value, key)) {
      const found = pickList(value[key], depth + 1);
      if (found) return found;
    }
  }
  return null;
}

function getId(item) {
  if (!item || typeof item !== 'object') return null;
  for (const key of ['id', 'shipment_id', 'shipmentId', 'uuid']) {
    const value = item[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  }
  return null;
}

function label(item, id) {
  const parts = [];
  for (const key of ['name', 'reference', 'booking_number', 'booking', 'container_number', 'container']) {
    const value = item && item[key];
    if (typeof value === 'string' && value.trim()) parts.push(value.trim());
  }
  return parts.length ? parts.join(' · ') : `Shipment ${id}`;
}

function shipmentRef(id) {
  return `${ADAPTER}@shipment=${encodeURIComponent(id)}`;
}

function unwrapShipment(payload) {
  if (payload && payload.shipment && typeof payload.shipment === 'object') return payload.shipment;
  if (payload && payload.data && typeof payload.data === 'object' && !Array.isArray(payload.data)) return payload.data;
  return payload;
}

async function resolveShipment(id, signal, ctx) {
  if (!id) throw fail('OBJECT_INVALID_REF', '运单 ID 不能为空');
  const payload = await callTool(ctx, 'get_shipment', { id }, signal);
  const data = unwrapShipment(payload);
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw fail(null, 'BerthTime 返回的运单格式无法识别');
  }
  return { type: 'shipment', data };
}

async function resolveCollection(view, signal, ctx) {
  const tool = VIEW_TOOLS[view];
  if (!tool) throw fail('OBJECT_INVALID_REF', '未知的运单集合视图');
  const payload = await callTool(ctx, tool, {}, signal);
  const rows = pickList(payload);
  if (!rows) throw fail(null, 'BerthTime 返回的运单列表格式无法识别');
  const items = [];
  for (const row of rows) {
    const id = getId(row);
    if (id) items.push({ ref: shipmentRef(id), text: label(row, id) });
  }
  if (rows.length > 0 && items.length === 0) {
    throw fail(null, 'BerthTime 运单列表缺少可用的运单 ID');
  }
  return { type: 'shipments', data: { view, items } };
}

export async function resolve(address, options, ctx) {
  const match = ADDRESS_RE.exec(typeof address === 'string' ? address : '');
  if (!match) throw fail('OBJECT_INVALID_REF', '未知的 BerthTime 地址');
  let value;
  try {
    value = decodeURIComponent(match[2]);
  } catch {
    throw fail('OBJECT_INVALID_REF', '地址编码无效');
  }
  const signal = options && options.signal;
  if (match[1] === 'shipments') return resolveCollection(value, signal, ctx);
  return resolveShipment(value, signal, ctx);
}
