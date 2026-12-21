const ADAPTER_ID = 'invos-03ea40c1';
const SOURCE_CURRENT_PERIOD = 'invos_03ea40c1_current_period';
const SOURCE_LIST_INVOICES = 'invos_03ea40c1_list_invoices';
const PERIOD_RE = /^[1-9]\d{2}(0[2468]|1[02])$/;
const PERIOD_IN_TEXT = /(?:^|[^\d])([1-9]\d{2}(?:0[2468]|1[02]))(?=[^\d]|$)/;

function makeError(message, code) {
  return Object.assign(new Error(message), code ? { code } : {});
}

function contentText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  return content
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n');
}

function normalizeError(error) {
  const message = error && typeof error.message === 'string'
    ? error.message
    : String(error ?? '上游讀取失敗');
  const authPattern = /401|unauthori[sz]ed|forbidden|bearer|invalid[^\n]*(?:token|key)|金鑰|授權|授权/i;
  const code = authPattern.test(message) ? 'OBJECT_AUTH_REQUIRED' : 'OBJECT_READ_FAILED';
  return makeError(message || '上游讀取失敗', code);
}

function decodeResult(result) {
  if (result && result.structuredContent != null) {
    return result.structuredContent;
  }
  const text = contentText(result);
  if (!text) {
    throw makeError('上游未回傳可解析資料', 'OBJECT_READ_FAILED');
  }
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

async function callMcp(source, args, ctx) {
  let result;
  try {
    result = await ctx.mcp.call(source, args);
  } catch (error) {
    throw normalizeError(error);
  }
  if (result && result.isError) {
    throw normalizeError(new Error(contentText(result) || '上游工具回傳錯誤'));
  }
  return decodeResult(result);
}

function parseAddress(address) {
  const match = /^period=(current|\d{5,7})$/.exec(String(address ?? ''));
  if (!match) {
    throw makeError('位址格式錯誤，應為 period=current 或 period=11506', 'OBJECT_INVALID_REF');
  }
  const requested = match[1];
  if (requested !== 'current' && !PERIOD_RE.test(requested)) {
    throw makeError('發票期別格式錯誤，期別月份須為偶數月（例如 11506）', 'OBJECT_INVALID_REF');
  }
  return requested;
}

function toPeriod(value) {
  if (value == null) return null;
  const text = String(value).trim();
  if (PERIOD_RE.test(text)) return text;
  const match = PERIOD_IN_TEXT.exec(text);
  return match ? match[1] : null;
}

function findPeriod(data) {
  const json = JSON.stringify(data);
  if (json) {
    const named = /"[^"]*(?:period|期別|期别)[^"]*"\s*:\s*"?([^",}\]]+)/i.exec(json);
    if (named) {
      const period = toPeriod(named[1]);
      if (period) return period;
    }
    const match = PERIOD_IN_TEXT.exec(json);
    if (match) return match[1];
  }
  return toPeriod(data);
}

function normalizeList(raw) {
  if (Array.isArray(raw)) return { invoices: raw };
  if (raw && typeof raw === 'object') {
    for (const key of ['invoices', 'items', 'records', 'list', 'data']) {
      if (Array.isArray(raw[key])) {
        const rest = { ...raw };
        delete rest[key];
        const result = { invoices: raw[key] };
        if (Object.keys(rest).length) result.list_meta = rest;
        return result;
      }
    }
  }
  return { invoice_result: raw };
}

export async function resolve(address, _options, ctx) {
  const requested = parseAddress(address);
  let period = requested;
  let periodInfo = null;

  if (requested === 'current') {
    periodInfo = await callMcp(SOURCE_CURRENT_PERIOD, {}, ctx);
    period = findPeriod(periodInfo);
    if (!period) {
      throw makeError('無法從上游回應辨識目前發票期別', 'OBJECT_READ_FAILED');
    }
  }

  const rawList = await callMcp(SOURCE_LIST_INVOICES, { period }, ctx);
  const data = { period, ...normalizeList(rawList) };
  if (periodInfo !== null) data.current_period = periodInfo;

  return { type: 'period', data };
}
