const PRICE_REF = /^price=(\d{4}-\d{2}-\d{2})$/;
const BILL_REF = /^bill=(\d{5})$/;
const ALERT_REF = /^alert=([A-Za-z0-9._~+=-]{8,200})$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function adapterError(message, code) {
  return Object.assign(new Error(message), { code });
}

function invalidRef() {
  return adapterError('地址格式不受支持', 'OBJECT_INVALID_REF');
}

function isValidDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day;
}

function textOf(result) {
  const content = result && Array.isArray(result.content) ? result.content : [];
  return content
    .filter((item) => item && item.type === 'text' && typeof item.text === 'string')
    .map((item) => item.text)
    .join('\n');
}

function upstreamError(result, label) {
  const text = textOf(result).trim();
  const lower = text.toLowerCase();
  let code = 'UPSTREAM_ERROR';
  if (/token|auth|unauthor|forbid|accesso|autorizz|non valid/.test(lower)) {
    code = 'OBJECT_AUTH_REQUIRED';
  } else if (/not found|no data|nessun|non trovato|missing|non disponibile/.test(lower)) {
    code = 'OBJECT_NOT_FOUND';
  }
  const detail = text ? `：${text.slice(0, 240)}` : '';
  return adapterError(`${label}读取失败${detail}`, code);
}

function parsePayload(result) {
  const structured = result.structuredContent;
  if (structured && typeof structured === 'object' && Object.keys(structured).length > 0) {
    return structured;
  }
  const text = textOf(result).trim();
  if (text) {
    try {
      const parsed = JSON.parse(text);
      if (parsed !== null) return parsed;
    } catch {
      // 文本不是 JSON 时，退回 structuredContent 或空值校验。
    }
  }
  return structured;
}

function hasContent(data) {
  if (Array.isArray(data)) return data.length > 0;
  return Boolean(data && typeof data === 'object' && Object.keys(data).length > 0);
}

function extractData(result, label, allowEmpty) {
  if (!result || result.isError) throw upstreamError(result, label);
  const data = parsePayload(result);
  if (data && typeof data === 'object' && data.ok === false) {
    throw adapterError(`${label}读取失败：上游返回失败状态`, 'UPSTREAM_ERROR');
  }
  if (data && typeof data === 'object' && typeof data.error === 'string' && data.error.trim()) {
    throw adapterError(`${label}读取失败：${data.error.slice(0, 240)}`, 'UPSTREAM_ERROR');
  }
  if (!allowEmpty && !hasContent(data)) {
    throw adapterError(`${label}读取失败：上游未返回有效数据`, 'UPSTREAM_INVALID_RESPONSE');
  }
  if (typeof data !== 'object' || data === null) {
    throw adapterError(`${label}读取失败：上游响应不是对象或数组`, 'UPSTREAM_INVALID_RESPONSE');
  }
  return data;
}

function reportedDate(data) {
  if (Array.isArray(data)) return null;
  for (const key of ['date', 'day', 'giorno']) {
    const value = data[key];
    if (typeof value === 'string' && ISO_DATE.test(value)) return value;
  }
  return null;
}

function reportedCap(data) {
  if (Array.isArray(data)) return null;
  for (const key of ['cap', 'postalCode', 'postal_code', 'zip']) {
    const value = data[key];
    if (typeof value === 'string' && /^\d{5}$/.test(value)) return value;
  }
  return null;
}

async function resolvePrice(date, ctx) {
  const result = await ctx.mcp.call('get_day_ahead_prices', { date });
  const data = extractData(result, '电价', false);
  const actualDate = reportedDate(data);
  if (actualDate && actualDate !== date) {
    throw adapterError(`上游返回的日期 ${actualDate} 与请求日期不一致`, 'OBJECT_NOT_FOUND');
  }
  return { type: 'price', data };
}

async function resolveBill(cap, ctx) {
  const result = await ctx.mcp.call('find_best_electricity_offers', { cap });
  const data = extractData(result, '报价与账单估算', false);
  const actualCap = reportedCap(data);
  if (actualCap && actualCap !== cap) {
    throw adapterError(`上游返回的 CAP ${actualCap} 与请求不一致`, 'OBJECT_NOT_FOUND');
  }
  return { type: 'bill', data };
}

async function resolveAlert(token, ctx) {
  const result = await ctx.mcp.call('list_offer_alerts', { token });
  const data = extractData(result, '优惠提醒', true);
  return { type: 'alert', data: Array.isArray(data) ? { alerts: data } : data };
}

export async function resolve(address, { signal, version }, ctx) {
  if (typeof address !== 'string') throw invalidRef();
  let match = PRICE_REF.exec(address);
  if (match) {
    if (!isValidDate(match[1])) throw invalidRef();
    return resolvePrice(match[1], ctx);
  }
  match = BILL_REF.exec(address);
  if (match) return resolveBill(match[1], ctx);
  match = ALERT_REF.exec(address);
  if (match) return resolveAlert(match[1], ctx);
  throw invalidRef();
}
