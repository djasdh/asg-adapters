const ADAPTER_ID = 'bazi-13e44c4b';
const REF_PREFIX = `${ADAPTER_ID}@`;

const invalid = (message = '地址格式无效') => Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
const notFound = (message = '未找到对应对象') => Object.assign(new Error(message), { code: 'OBJECT_NOT_FOUND' });
const enc = (value) => encodeURIComponent(value);
const ref = (address) => `${REF_PREFIX}${address}`;
const pad = (value, size = 2) => String(value).padStart(size, '0');

function decode(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    throw invalid('地址编码无效');
  }
}

function oneLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function oneOf(value, values) {
  if (!values.includes(value)) throw invalid(`不支持的取值：${value}`);
  return value;
}

function numberIn(value, min, max) {
  const number = Number(value);
  if (value === '' || !Number.isFinite(number) || number < min || number > max) {
    throw invalid('数值超出范围');
  }
  return number;
}

function optionalText(value, max) {
  if (value === '') return undefined;
  if (value.length > max) throw invalid('文本过长');
  return value;
}

function optionalCountry(value) {
  if (value === '') return undefined;
  if (!/^[A-Za-z]{2}$/.test(value)) throw invalid('国家代码无效');
  return value.toUpperCase();
}

function isObject(value) {
  return value !== null && typeof value === 'object';
}

function isRealDate(year, month, day) {
  const probe = new Date(Date.UTC(year, month - 1, day));
  return probe.getUTCFullYear() === year && probe.getUTCMonth() === month - 1 && probe.getUTCDate() === day;
}

function isTimeRange(year, hour, minute) {
  if (year < 1900) return false;
  if (year > 2100) return false;
  if (hour < 0) return false;
  if (hour > 23) return false;
  if (minute < 0) return false;
  return minute <= 59;
}

function parseWhen(text) {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(text);
  if (!match) throw invalid('出生日期格式无效');
  const [year, month, day, hour, minute] = match.slice(1).map(Number);
  const real = isRealDate(year, month, day);
  const range = isTimeRange(year, hour, minute);
  if (!real) throw invalid('出生日期不存在');
  if (!range) throw invalid('出生时间超出范围');
  return { birthYear: year, birthMonth: month, birthDay: day, birthHour: hour, birthMinute: minute };
}

function applyOptionalFields(birth, rest) {
  const country = optionalCountry(decode(rest[0]));
  const timezone = optionalText(decode(rest[1]), 64);
  const location = optionalText(decode(rest[2]), 80);
  if (country) birth.country = country;
  if (timezone) birth.timezone = timezone;
  if (location) birth.location = location;
  const flag = rest[3] ?? '';
  if (flag === 'u') birth.hourUnknown = true;
  else if (flag !== '') throw invalid('未知的出生标记');
}

function parseBirth(raw) {
  const parts = raw.split(',');
  if (parts.length !== 7 && parts.length !== 8) throw invalid('出生信息字段数量无效');
  const birth = parseWhen(parts[0]);
  birth.calendarType = oneOf(decode(parts[1]), ['solar', 'lunar']);
  birth.gender = oneOf(decode(parts[2]), ['male', 'female']);
  birth.longitude = numberIn(decode(parts[3]), -180, 180);
  applyOptionalFields(birth, parts.slice(4));
  return birth;
}

function birthToken(birth) {
  const date = `${pad(birth.birthYear, 4)}-${pad(birth.birthMonth)}-${pad(birth.birthDay)}T${pad(birth.birthHour)}:${pad(birth.birthMinute)}`;
  const parts = [
    date,
    birth.calendarType,
    birth.gender,
    String(birth.longitude),
    birth.country ?? '',
    enc(birth.timezone ?? ''),
    enc(birth.location ?? '')
  ];
  if (birth.hourUnknown) parts.push('u');
  return parts.join(',');
}

function parsePair(raw) {
  const parts = raw.split(';');
  if (parts.length !== 2) throw invalid('合盘地址需要两个人的出生令牌');
  return [parseBirth(parts[0]), parseBirth(parts[1])];
}

function parseAlmanac(raw) {
  const first = raw.indexOf(',');
  if (first < 0) throw invalid('黄历地址格式无效');
  const second = raw.indexOf(',', first + 1);
  if (second < 0) throw invalid('黄历地址格式无效');
  const startDate = raw.slice(0, first);
  const daysText = raw.slice(first + 1, second);
  const activity = decode(raw.slice(second + 1));
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate)) throw invalid('日期格式无效');
  const days = numberIn(daysText, 1, 31);
  if (!Number.isInteger(days)) throw invalid('天数必须为整数');
  if (activity.length > 8) throw invalid('活动词过长');
  const input = { startDate, days };
  if (activity) input.activity = activity;
  return input;
}

function knowledgeParts(parts) {
  const query = decode(parts[0]).trim();
  if (!query) throw invalid('查询词不能为空');
  if (query.length > 120) throw invalid('查询词过长');
  const locale = oneOf(parts[1], ['en', 'zh']);
  const url = parts.length === 3 ? decode(parts[2]) : '';
  if (url && !/^https?:\/\//i.test(url)) throw invalid('页面地址无效');
  return { query, locale, url };
}

function parseKnowledge(raw) {
  const parts = raw.split(',');
  if (parts.length !== 2 && parts.length !== 3) throw invalid('知识库地址格式无效');
  return knowledgeParts(parts);
}

function textOf(response) {
  const blocks = response?.content ?? [];
  return blocks.filter((item) => item?.type === 'text').map((item) => item.text ?? '').join('\n').trim();
}

async function call(tool, args, ctx) {
  const response = await ctx.mcp.call(tool, args);
  if (response?.isError) throw new Error(oneLine(textOf(response)) || '上游工具返回错误');
  if (response?.structuredContent != null) return response.structuredContent;
  const text = textOf(response);
  if (!text) throw new Error('上游工具返回空结果');
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

function urlString(value) {
  return /^https?:\/\//i.test(value) ? value : '';
}

function findUrl(value, depth = 0) {
  if (typeof value === 'string') return urlString(value);
  if (depth > 2) return '';
  if (!isObject(value)) return '';
  for (const item of Object.values(value)) {
    const found = findUrl(item, depth + 1);
    if (found) return found;
  }
  return '';
}

function directUrl(hit) {
  for (const key of ['url', 'link', 'href', 'pageUrl', 'sourceUrl']) {
    const value = hit[key];
    if (typeof value === 'string') {
      const found = urlString(value);
      if (found) return found;
    }
  }
  return '';
}

function hitUrl(hit) {
  if (!isObject(hit)) return '';
  if (Array.isArray(hit)) return '';
  const direct = directUrl(hit);
  if (direct) return direct;
  return findUrl(hit);
}

function isHit(item) {
  return Boolean(hitUrl(item));
}

function findHits(value, depth = 0) {
  if (depth > 4) return [];
  if (Array.isArray(value)) return hitsInArray(value, depth);
  if (!isObject(value)) return [];
  for (const item of Object.values(value)) {
    const hits = findHits(item, depth + 1);
    if (hits.length) return hits;
  }
  return [];
}

function hitsInArray(items, depth) {
  const direct = items.filter(isHit);
  if (direct.length) return direct;
  return items.flatMap((item) => findHits(item, depth + 1)).slice(0, 50);
}

function pick(hit, keys) {
  for (const key of keys) {
    const value = hit?.[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

function hitTitle(hit) {
  return pick(hit, ['title', 'pageTitle', 'name', 'heading', 'label']);
}

function hitExcerpt(hit) {
  return pick(hit, ['excerpt', 'snippet', 'description', 'summary', 'content', 'text']);
}

function hitText(hit) {
  return oneLine([hitTitle(hit), hitExcerpt(hit), hitUrl(hit)].filter(Boolean).join(' — '));
}

function knowledgeResult(query, locale, hit) {
  const base = `${enc(query)},${locale}`;
  return {
    ref: ref(`knowledge=${base},${enc(hitUrl(hit))}`),
    text: hitText(hit)
  };
}

function normalizeQuery(query) {
  const text = oneLine(query);
  if (!text) throw new Error('查询词不能为空');
  if (text.length > 120) throw new Error('查询词不能超过 120 个字符');
  return text;
}

function errorMessage(error) {
  return oneLine(error?.message ?? error ?? '未知错误') || '未知错误';
}

async function resolveChart(raw, ctx) {
  const birth = parseBirth(raw);
  const data = await call('bazi_chart', { birth }, ctx);
  const token = birthToken(birth);
  return {
    type: 'chart',
    data,
    links: {
      luck: { ref: ref(`luck=${token}`), text: '大运' },
      trajectory: { ref: ref(`trajectory=${token}`), text: '人生轨迹' }
    }
  };
}

async function resolveLuck(raw, ctx) {
  const birth = parseBirth(raw);
  const data = await call('bazi_luck', { birth }, ctx);
  const token = birthToken(birth);
  return {
    type: 'luck',
    data,
    links: {
      chart: { ref: ref(`chart=${token}`), text: '命盘' },
      trajectory: { ref: ref(`trajectory=${token}`), text: '人生轨迹' }
    }
  };
}

async function resolveTrajectory(raw, ctx) {
  const birth = parseBirth(raw);
  const data = await call('bazi_trajectory', { birth }, ctx);
  const token = birthToken(birth);
  return {
    type: 'trajectory',
    data,
    links: {
      chart: { ref: ref(`chart=${token}`), text: '命盘' },
      luck: { ref: ref(`luck=${token}`), text: '大运' }
    }
  };
}

async function resolveCompatibility(raw, ctx) {
  const [personA, personB] = parsePair(raw);
  const data = await call('bazi_compat', { personA, personB }, ctx);
  return {
    type: 'compatibility',
    data,
    links: {
      chartA: { ref: ref(`chart=${birthToken(personA)}`), text: '甲方命盘' },
      chartB: { ref: ref(`chart=${birthToken(personB)}`), text: '乙方命盘' }
    }
  };
}

async function resolveAlmanac(raw, ctx) {
  const input = parseAlmanac(raw);
  const data = await call('bazi_almanac', input, ctx);
  return { type: 'almanac', data };
}

async function resolveKnowledge(raw, ctx) {
  const { query, locale, url } = parseKnowledge(raw);
  const data = await call('bazi_knowledge', { query, locale }, ctx);
  const hits = findHits(data);
  const hit = url ? hits.find((item) => hitUrl(item) === url) : hits[0];
  if (!hit) throw notFound('知识库中未找到对应条目');
  return {
    type: 'knowledge',
    data: {
      query,
      locale,
      title: hitTitle(hit),
      url: hitUrl(hit),
      excerpt: hitExcerpt(hit),
      result: hit
    }
  };
}

const HANDLERS = {
  chart: resolveChart,
  luck: resolveLuck,
  trajectory: resolveTrajectory,
  compatibility: resolveCompatibility,
  almanac: resolveAlmanac,
  knowledge: resolveKnowledge
};

export async function resolve(address, { signal, version }, ctx) {
  const eq = typeof address === 'string' ? address.indexOf('=') : -1;
  const kind = eq > 0 ? address.slice(0, eq) : '';
  const handler = Object.hasOwn(HANDLERS, kind) ? HANDLERS[kind] : null;
  if (!handler) throw invalid();
  return handler(address.slice(eq + 1), ctx);
}

export const engine = {
  id: 'gateway.search:bazi-13e44c4b',
  group: 'gateway.search',
  name: 'bazi',
  displayName: '八字知识库',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['十神', '真太阳时', '大运']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        if (options?.signal?.aborted) throw new Error('查询已取消');
        const text = normalizeQuery(query);
        const locale = /[\u3400-\u9fff]/.test(text) ? 'zh' : 'en';
        const data = await call('bazi_knowledge', { query: text, locale }, ctx);
        const limit = Math.min(Math.max(Number(options?.recallLimit) || 5, 1), 20);
        const results = findHits(data).slice(0, limit).map((hit) => knowledgeResult(text, locale, hit));
        if (!results.length) throw new Error('知识库未返回可引用的条目');
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: errorMessage(error) }
        };
      }
    }
  }
};
