const ADAPTER_ID = 'com-mambabuilt-google-flights-fares-ef4c6fb5';
const SOURCE = 'gff_fares';
const ROUTE_RE = /^route=([A-Z]{3})-([A-Z]{3}):(\d{4}-\d{2}-\d{2})$/;
const FLIGHT_RE = /^flight=([A-Z]{3})-([A-Z]{3}):(\d{4}-\d{2}-\d{2}):(\d+)$/;

function coded(code, message) {
  return Object.assign(new Error(message), { code });
}

function validDate(text) {
  const d = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === text;
}

function textOf(result) {
  if (!result || !Array.isArray(result.content)) return '';
  return result.content
    .filter((p) => p && p.type === 'text' && typeof p.text === 'string')
    .map((p) => p.text)
    .join('');
}

function parseJson(text) {
  if (!text) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function arrayFrom(value) {
  if (Array.isArray(value)) return value;
  if (!value || typeof value !== 'object') return null;
  for (const key of ['rows', 'items', 'results', 'data']) {
    if (Array.isArray(value[key])) return value[key];
  }
  return null;
}

function isSummaryRow(row) {
  const kind = String(row.type ?? row.row_type ?? row.kind ?? '').toLowerCase();
  return kind.includes('summary') || row.summary === true || row.is_summary === true;
}

function rowsOf(result) {
  const rows = arrayFrom(result.structuredContent) ?? arrayFrom(parseJson(textOf(result)));
  if (!rows) throw coded('OBJECT_UPSTREAM_ERROR', '上游返回内容无法解析为航班行数组');
  return rows.filter((row) => row && typeof row === 'object' && !isSummaryRow(row));
}

function upstreamFailure(result) {
  const message = textOf(result) || '上游工具返回错误';
  if (/APIFY_TOKEN|token|401|unauthori[sz]ed/i.test(message)) {
    return coded('OBJECT_AUTH_REQUIRED', message);
  }
  return coded('OBJECT_UPSTREAM_ERROR', message);
}

async function fetchRows(origin, dest, date, signal, ctx) {
  const args = {
    routes: [`${origin} to ${dest}`],
    departure_dates: [date],
    trip_type: 'one_way',
  };
  let result;
  try {
    result = await ctx.mcp.call(SOURCE, args, { signal });
  } catch (err) {
    throw coded('OBJECT_UPSTREAM_ERROR', `调用上游失败：${err?.message ?? err}`);
  }
  if (!result || result.isError) throw upstreamFailure(result);
  return rowsOf(result);
}

function pick(row, keys) {
  for (const key of keys) {
    if (row[key] !== undefined && row[key] !== null) return row[key];
  }
  return undefined;
}

function rowText(row, index) {
  const parts = [];
  const price = pick(row, ['price', 'price_total', 'total_price', 'lowest_price']);
  const currency = pick(row, ['currency']);
  const airlines = pick(row, ['airlines', 'airline', 'carriers']);
  if (price !== undefined) parts.push(`${price}${typeof currency === 'string' ? ` ${currency}` : ''}`);
  if (airlines !== undefined) parts.push(Array.isArray(airlines) ? airlines.join('/') : String(airlines));
  return parts.length ? parts.join(' · ') : `航班选项 ${index + 1}`;
}

async function resolveRoute(match, signal, ctx) {
  const [, origin, dest, date] = match;
  if (!validDate(date)) throw coded('OBJECT_INVALID_REF', `日期无效：${date}`);
  const rows = await fetchRows(origin, dest, date, signal, ctx);
  const items = rows.map((row, index) => ({
    ref: `${ADAPTER_ID}@flight=${origin}-${dest}:${date}:${index}`,
    text: rowText(row, index),
  }));
  return {
    type: 'collection',
    data: { route: `${origin}-${dest}`, departure_date: date, items },
  };
}

async function resolveFlight(match, signal, ctx) {
  const [, origin, dest, date, indexText] = match;
  if (!validDate(date)) throw coded('OBJECT_INVALID_REF', `日期无效：${date}`);
  const rows = await fetchRows(origin, dest, date, signal, ctx);
  const index = Number(indexText);
  const row = rows[index];
  if (!row) throw coded('OBJECT_NOT_FOUND', `未找到第 ${index} 个航班选项（共 ${rows.length} 个）`);
  return {
    type: 'flight',
    data: row,
    links: {
      route: {
        ref: `${ADAPTER_ID}@route=${origin}-${dest}:${date}`,
        text: `${origin} 至 ${dest} ${date} 的全部票价选项`,
      },
    },
  };
}

export async function resolve(address, { signal } = {}, ctx) {
  const routeMatch = ROUTE_RE.exec(address);
  if (routeMatch) return resolveRoute(routeMatch, signal, ctx);
  const flightMatch = FLIGHT_RE.exec(address);
  if (flightMatch) return resolveFlight(flightMatch, signal, ctx);
  throw coded('OBJECT_INVALID_REF', `无法识别的地址：${address}`);
}
