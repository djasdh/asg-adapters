const ZIP_RE = /^\d{3,5}(?:-\d{4})?$/;
const NUMBER_RE = /^(?:\d+\.?\d*|\.\d+)$/;
const YEAR_RE = /^(?:2023|2024)$/;

function fail(message, code) {
  return Object.assign(new Error(message), code ? { code } : {});
}

function invalidRef(detail) {
  return fail(detail ? `无效地址：${detail}` : '无效地址', 'OBJECT_INVALID_REF');
}

function errorText(result) {
  const text = result?.content?.find?.(item => item?.type === 'text')?.text;
  if (typeof text === 'string' && text.trim()) return text.trim().slice(0, 500);
  return '上游返回错误';
}

function parsePayload(result) {
  if (!result) throw fail('上游没有响应');
  if (result.isError) throw fail(errorText(result));
  let data = result.structuredContent;
  if (data === undefined || data === null) {
    const text = result.content?.find?.(item => item?.type === 'text')?.text;
    if (typeof text !== 'string' || !text.trim()) throw fail('上游响应缺少数据');
    try {
      data = JSON.parse(text);
    } catch {
      throw fail('上游响应不是有效 JSON');
    }
  }
  if (typeof data !== 'object' || data === null) throw fail('上游响应格式异常');
  return data;
}

function splitZip(raw) {
  const index = raw.indexOf('?');
  const zip = index === -1 ? raw : raw.slice(0, index);
  if (!ZIP_RE.test(zip)) throw invalidRef('ZIP 格式应为 5 位或 ZIP+4');
  const query = index === -1 ? '' : raw.slice(index + 1);
  return { zip, params: new URLSearchParams(query) };
}

function assertKnownKeys(params, allowed) {
  for (const key of params.keys()) {
    if (!allowed.includes(key)) throw invalidRef(`不支持的参数 ${key}`);
  }
}

function singleParam(params, key) {
  const values = params.getAll(key);
  if (values.length > 1) throw invalidRef(`参数 ${key} 只能出现一次`);
  return values.length ? values[0] : null;
}

function parseNumber(value, label) {
  if (!NUMBER_RE.test(value)) throw invalidRef(`${label} 必须是数字`);
  const number = Number(value);
  if (!Number.isFinite(number)) throw invalidRef(`${label} 不是有限数字`);
  return number;
}

function parseEmission(raw) {
  const { zip, params } = splitZip(raw);
  assertKnownKeys(params, ['year']);
  const year = singleParam(params, 'year');
  if (year !== null && !YEAR_RE.test(year)) throw invalidRef('year 只能是 2023 或 2024');
  return { zip, year };
}

function parseCarbon(raw) {
  const { zip, params } = splitZip(raw);
  assertKnownKeys(params, ['kwh', 'renewable']);
  const kwhText = singleParam(params, 'kwh');
  if (kwhText === null) throw invalidRef('缺少 kwh 参数');
  const kwh = parseNumber(kwhText, 'kwh');
  if (kwh <= 0) throw invalidRef('kwh 必须大于 0');
  const renewableText = singleParam(params, 'renewable');
  let renewable;
  if (renewableText !== null) {
    renewable = parseNumber(renewableText, 'renewable');
    if (renewable < 0) throw invalidRef('renewable 不能为负数');
  }
  return { zip, kwh, renewable };
}

async function callTool(tool, args, ctx, signal) {
  const result = await ctx.mcp.call(tool, args, signal ? { signal } : undefined);
  return parsePayload(result);
}

async function resolveEmission(raw, ctx, signal) {
  const { zip, year } = parseEmission(raw);
  const args = year === null ? { zip } : { zip, year };
  const data = await callTool('emission_factors_lookup_emission_factor', args, ctx, signal);
  return { type: 'emission', data };
}

async function resolveCarbon(raw, ctx, signal) {
  const { zip, kwh, renewable } = parseCarbon(raw);
  const args = { zip, kwh };
  if (renewable !== undefined) args.renewable_kwh = renewable;
  const data = await callTool('emission_factors_calculate_emissions', args, ctx, signal);
  const ref = `emission-factors-abdf1b80@emission=${zip}`;
  return {
    type: 'carbon',
    data,
    links: { grid_factor: { ref, text: `ZIP ${zip} 的 eGRID 电网排放因子` } }
  };
}

export async function resolve(address, { signal } = {}, ctx) {
  const match = /^([a-z]+)=(.+)$/.exec(address);
  if (!match) throw invalidRef();
  const [, kind, raw] = match;
  if (kind === 'emission') return resolveEmission(raw, ctx, signal);
  if (kind === 'carbon') return resolveCarbon(raw, ctx, signal);
  throw invalidRef(`未知对象类型 ${kind}`);
}
