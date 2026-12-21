const ADAPTER_ID = 'multifate-bazi-ziwei-zi-wei-dou-shu-55f55f49';

const ZIWEI_TOOL = 'ziwei_chart';
const DALIUREN_TOOL = 'daliuren_chart';

const ZIWEI_KEYS = new Set([
  'date', 'gender', 'calendar', 'leapMonth', 'hourBranch', 'time',
  'timeZone', 'birthPlace', 'asOf'
]);
const DALIUREN_KEYS = new Set(['dateTime', 'instant', 'timeZone']);

const DATE_RE = /^\d{4}-\d{1,2}-\d{1,2}$/;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^\d{1,2}:\d{2}$/;
const DATE_TIME_RE = /^\d{4}-\d{1,2}-\d{1,2} \d{1,2}:\d{2}$/;
const INSTANT_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/;

const CHINESE_BRANCHES = [...'子丑寅卯辰巳午未申酉戌亥'];
const PINYIN_BRANCHES = ['zi', 'chou', 'yin', 'mao', 'chen', 'si', 'wu', 'wei', 'shen', 'you', 'xu', 'hai'];

function fail(message, code = 'OBJECT_INVALID_REF') {
  throw Object.assign(new Error(message), { code });
}

function has(params, key) {
  return Object.hasOwn(params, key);
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function requireText(params, key) {
  const value = params[key];
  if (typeof value !== 'string') fail(`缺少参数 ${key}`);
  const text = value.trim();
  if (!text) fail(`参数 ${key} 不能为空`);
  return text;
}

function optionalText(params, key) {
  if (!has(params, key)) return undefined;
  return requireText(params, key);
}

function optionalBool(params, key) {
  if (!has(params, key)) return undefined;
  const value = params[key];
  if (value === 'true') return true;
  if (value === 'false') return false;
  fail(`参数 ${key} 只能是 true 或 false`);
}

function chooseOne(params, keys) {
  const present = keys.filter((key) => has(params, key));
  if (present.length !== 1) fail(`必须且只能提供 ${keys.join(' 或 ')}`);
  return present[0];
}

function checkAllowed(params, allowed) {
  for (const key of Object.keys(params)) {
    if (!allowed.has(key)) fail(`不支持的参数 ${key}`);
  }
}

function parseParams(raw) {
  if (!raw) fail('缺少地址参数');
  const params = {};
  for (const [key, value] of new URLSearchParams(raw)) {
    if (has(params, key)) fail(`重复参数 ${key}`);
    params[key] = value;
  }
  return params;
}

function normalizeBranch(value) {
  if (/^\d+$/.test(value)) {
    const index = Number(value);
    if (!Number.isInteger(index) || index < 0 || index > 11) fail('hourBranch 序号应为 0 到 11');
    return index;
  }
  const lower = value.toLowerCase();
  if (CHINESE_BRANCHES.includes(value) || PINYIN_BRANCHES.includes(lower)) return lower;
  fail('hourBranch 应为地支、拼音或 0 到 11 的序号');
}

function parseCalendar(params) {
  const calendar = optionalText(params, 'calendar');
  if (calendar === undefined) return undefined;
  if (calendar !== 'solar' && calendar !== 'lunar') fail('calendar 只能是 solar 或 lunar');
  return calendar;
}

function addZiweiRequired(params, args) {
  const date = requireText(params, 'date');
  if (!DATE_RE.test(date)) fail('date 格式应为 YYYY-MM-DD');
  const asOf = requireText(params, 'asOf');
  if (!DAY_RE.test(asOf)) fail('asOf 格式应为 YYYY-MM-DD');
  const gender = requireText(params, 'gender');
  if (gender !== 'male' && gender !== 'female') fail('gender 只能是 male 或 female');
  Object.assign(args, { date, gender, asOf });
}

function addZiweiHour(params, args) {
  const key = chooseOne(params, ['hourBranch', 'time']);
  const value = requireText(params, key);
  if (key === 'time') {
    if (!TIME_RE.test(value)) fail('time 格式应为 HH:mm');
    args.time = value;
    return;
  }
  args.hourBranch = normalizeBranch(value);
}

function copyOptional(params, args, keys) {
  for (const key of keys) {
    const value = optionalText(params, key);
    if (value !== undefined) args[key] = value;
  }
}

function addZiweiOptions(params, args) {
  const calendar = parseCalendar(params);
  if (calendar !== undefined) args.calendar = calendar;
  const leapMonth = optionalBool(params, 'leapMonth');
  if (leapMonth !== undefined) args.leapMonth = leapMonth;
  copyOptional(params, args, ['timeZone', 'birthPlace']);
}

function validateZiwei(params) {
  checkAllowed(params, ZIWEI_KEYS);
  const args = {};
  addZiweiRequired(params, args);
  addZiweiHour(params, args);
  addZiweiOptions(params, args);
  return args;
}

function isInstant(value) {
  if (!INSTANT_RE.test(value)) return false;
  return !Number.isNaN(Date.parse(value));
}

function validateDaliuren(params) {
  checkAllowed(params, DALIUREN_KEYS);
  const key = chooseOne(params, ['dateTime', 'instant']);
  const value = requireText(params, key);
  if (key === 'dateTime') {
    if (!DATE_TIME_RE.test(value)) fail('dateTime 格式应为 YYYY-MM-DD HH:mm');
  } else if (!isInstant(value)) {
    fail('instant 应为带 Z 或时区偏移的 ISO 8601 时间');
  }
  const args = { [key]: value };
  const timeZone = optionalText(params, 'timeZone');
  if (timeZone !== undefined) args.timeZone = timeZone;
  return args;
}

function extractText(result) {
  if (!result || !Array.isArray(result.content)) return '';
  const part = result.content.find((item) => item && item.type === 'text' && typeof item.text === 'string');
  return part ? part.text : '';
}

function parseChartResult(result) {
  if (isPlainObject(result.structuredContent)) return result.structuredContent;
  const text = extractText(result);
  if (!text) fail('上游未返回命盘 JSON', 'UPSTREAM_ERROR');
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    fail('上游返回的文本不是有效 JSON', 'UPSTREAM_ERROR');
  }
  if (!isPlainObject(data)) fail('上游返回的命盘不是 JSON 对象', 'UPSTREAM_ERROR');
  return data;
}

async function callTool(tool, args, ctx) {
  const result = await ctx.mcp.call(tool, args);
  if (!result || result.isError) {
    const detail = extractText(result).trim();
    const suffix = detail ? `：${detail.slice(0, 300)}` : '';
    fail(`${tool} 调用失败${suffix}`, 'UPSTREAM_ERROR');
  }
  return parseChartResult(result);
}

function splitAddress(address) {
  const index = typeof address === 'string' ? address.indexOf('=') : -1;
  if (index <= 0) fail('未知地址格式');
  return { type: address.slice(0, index), raw: address.slice(index + 1) };
}

export async function resolve(address, { signal, version } = {}, ctx) {
  const { type, raw } = splitAddress(address);
  if (type === 'ziwei_chart') {
    const data = await callTool(ZIWEI_TOOL, validateZiwei(parseParams(raw)), ctx);
    return { type: 'ziwei_chart', data };
  }
  if (type === 'daliuren_chart') {
    const data = await callTool(DALIUREN_TOOL, validateDaliuren(parseParams(raw)), ctx);
    return { type: 'daliuren_chart', data };
  }
  fail(`未知对象类型 ${type}`);
}
