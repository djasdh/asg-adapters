const ADAPTER = 'korea-filings-radar-verified-event-d-d9dbdccc';
const TOOL = 'kr-data-labs/korea-stock-market-filings-scraper-kospi-kosdaq-opendart';
const ADDRESS = /^(filing|event|contract)=(\d{14})$/;
const COLLECTION_KEYS = ['items', 'records', 'results', 'data'];

function fail(code, message, cause) {
  const error = new Error(message);
  error.code = code;
  if (cause !== undefined) error.cause = cause;
  return error;
}

function isRow(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function parseAddress(address) {
  if (typeof address !== 'string') {
    throw fail('OBJECT_INVALID_REF', '地址必须是字符串');
  }
  const match = ADDRESS.exec(address.trim());
  if (!match) {
    throw fail('OBJECT_INVALID_REF', '地址应为 filing、event 或 contract 加 14 位受理编号');
  }
  return { type: match[1], rceptNo: match[2] };
}

function makeRef(type, rceptNo) {
  return `${ADAPTER}@${type}=${rceptNo}`;
}

function textOf(result) {
  if (typeof result?.content === 'string') return result.content.trim();
  const parts = [];
  if (Array.isArray(result?.content)) {
    for (const block of result.content) {
      if (block?.type === 'text' && typeof block.text === 'string') parts.push(block.text);
    }
  }
  return parts.join('\n').trim();
}

function tryJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function parseBlock(block) {
  const direct = tryJson(block.trim());
  if (direct !== undefined) return direct;
  const lines = block.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    if (!/^[\[{]/.test(lines[index])) continue;
    const parsed = tryJson(lines.slice(index).join('\n'));
    if (parsed !== undefined) return parsed;
  }
  return undefined;
}

function parseJsonText(text) {
  const fenced = Array.from(text.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi), (match) => match[1]);
  for (const block of [text, ...fenced.reverse()]) {
    const parsed = parseBlock(block);
    if (parsed !== undefined) return parsed;
  }
  return undefined;
}

function parseNdjson(text) {
  const rows = [];
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('{')) continue;
    const parsed = tryJson(trimmed);
    if (isRow(parsed) && typeof parsed.rcept_no === 'string') rows.push(parsed);
  }
  return rows;
}

function rowsOf(value) {
  if (Array.isArray(value)) return value.filter(isRow);
  if (!value || typeof value !== 'object') return null;
  for (const key of COLLECTION_KEYS) {
    const rows = rowsOf(value[key]);
    if (rows !== null) return rows;
  }
  return typeof value.rcept_no === 'string' ? [value] : null;
}

function isAuthMessage(message) {
  return /unauthori[sz]ed|forbidden|auth(?:entication|orization)?|token|401|403/i.test(message);
}

function decodeRows(result) {
  if (result?.isError) {
    const message = textOf(result) || '上游工具返回错误';
    const code = isAuthMessage(message) ? 'OBJECT_AUTH_REQUIRED' : 'UPSTREAM_ERROR';
    throw fail(code, message.slice(0, 1000));
  }
  const structuredRows = rowsOf(result?.structuredContent);
  if (structuredRows !== null) return structuredRows;
  const text = textOf(result);
  if (!text) throw fail('UPSTREAM_ERROR', '上游未返回可解析的数据');
  const parsedRows = rowsOf(parseJsonText(text));
  if (parsedRows !== null) return parsedRows;
  const looseRows = parseNdjson(text);
  if (looseRows.length) return looseRows;
  throw fail('UPSTREAM_ERROR', '无法从上游响应中解析披露记录');
}

async function runRecent(ctx) {
  let result;
  try {
    result = await ctx.mcp.call(TOOL, {});
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause);
    const code = isAuthMessage(message) ? 'OBJECT_AUTH_REQUIRED' : 'UPSTREAM_ERROR';
    throw fail(code, `调用上游失败: ${message}`, cause);
  }
  return decodeRows(result);
}

function eventText(row) {
  return typeof row.event_type === 'string' ? `披露事件 ${row.event_type}` : '披露事件';
}

function project(type, row) {
  const id = row.rcept_no;
  const links = {};
  if (type !== 'filing') {
    links.filing = { ref: makeRef('filing', id), text: 'DART 披露记录' };
  }
  if (type !== 'event') {
    links.event = { ref: makeRef('event', id), text: eventText(row) };
  }
  if (type !== 'contract' && row.event_type === 'SUPPLY_CONTRACT') {
    links.contract = { ref: makeRef('contract', id), text: '供货合同' };
  }
  return { type, data: { ...row }, links };
}

export async function resolve(address, options, ctx) {
  const { type, rceptNo } = parseAddress(address);
  const rows = await runRecent(ctx);
  const row = rows.find((item) => item.rcept_no === rceptNo);
  if (!row) {
    throw fail('OBJECT_NOT_FOUND', `本次上游最新运行结果中未找到受理编号 ${rceptNo}`);
  }
  if (type === 'contract' && row.event_type !== 'SUPPLY_CONTRACT') {
    throw fail('OBJECT_NOT_FOUND', `受理编号 ${rceptNo} 不是供货合同事件`);
  }
  return project(type, row);
}
