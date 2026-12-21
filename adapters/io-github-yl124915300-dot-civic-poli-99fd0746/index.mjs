const ALERTS = {
  'us-irs-dec31': { country: 'US' },
  'jp-furusato-dec31-jan10': { country: 'JP' },
  'de-kfw-dec31': { country: 'DE' },
  'uk-backdating-window': { country: 'UK' },
  'au-fy-check': { country: 'AU' }
};

const FORMS = {
  'US-5695': {
    country: 'US',
    query: 'Form 5695 residential clean energy credit',
    tokens: ['5695'],
    officialCode: 'IRS Form 5695'
  },
  'US-8812': {
    country: 'US',
    query: 'Schedule 8812 child tax credit',
    tokens: ['8812'],
    officialCode: 'IRS Schedule 8812'
  },
  'DE-458': {
    country: 'DE',
    query: 'KfW 458',
    tokens: ['458'],
    officialCode: 'KfW 458'
  },
  'UK-AA1A': {
    country: 'UK',
    query: 'DWP Form AA1A attendance allowance',
    tokens: ['AA1A'],
    officialCode: 'DWP Form AA1A'
  },
  'UK-PC1': {
    country: 'UK',
    query: 'DWP Form PC1 pension credit',
    tokens: ['PC1'],
    officialCode: 'DWP Form PC1'
  },
  'JP-1-10': {
    country: 'JP',
    query: '1/10 ワンストップ特例 ふるさと納税',
    tokens: ['1/10', 'ワンストップ'],
    officialCode: '日本 1/10 ワンストップ特例'
  },
  'AU-CCS': {
    country: 'AU',
    query: 'Services Australia CCS Child Care Subsidy',
    tokens: ['CCS'],
    officialCode: 'Services Australia CCS'
  }
};

const ID_KEYS = ['program_slug', 'id', 'form_code', 'code'];
const TITLE_KEYS = ['title', 'name', 'label', 'description'];
const FORM_KEYS = ['official_forms', 'forms', 'form'];

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function extractError(response) {
  const first = Array.isArray(response?.content) ? response.content[0] : null;
  return String(first?.text || '上游工具调用失败').slice(0, 500);
}

function parsePayload(response) {
  const structured = response?.structuredContent;
  if (structured && typeof structured === 'object') return structured;
  const block = Array.isArray(response?.content)
    ? response.content.find((part) => part?.type === 'text' && typeof part.text === 'string')
    : null;
  if (!block) throw fail('UPSTREAM_ERROR', '上游未返回可解析内容');
  try {
    return JSON.parse(block.text);
  } catch {
    throw fail('UPSTREAM_ERROR', '上游返回的内容不是有效 JSON');
  }
}

async function callTool(source, args, ctx) {
  const response = await ctx.mcp.call(source, args);
  if (response?.isError) throw fail('UPSTREAM_ERROR', extractError(response));
  const payload = parsePayload(response);
  if (payload && payload.ok === false) {
    throw fail('OBJECT_NOT_FOUND', String(payload.error || '上游返回失败'));
  }
  return payload;
}

function collectObjects(value, out = []) {
  if (Array.isArray(value)) {
    for (const item of value) collectObjects(item, out);
    return out;
  }
  if (!value || typeof value !== 'object') return out;
  out.push(value);
  for (const item of Object.values(value)) collectObjects(item, out);
  return out;
}

function directText(obj) {
  return Object.values(obj)
    .filter((value) => typeof value === 'string')
    .join(' ');
}

function hasAnyKey(obj, keys) {
  return keys.some((key) => obj[key] !== undefined && obj[key] !== null);
}

function scoreRecord(obj) {
  let score = 1;
  if (hasAnyKey(obj, ID_KEYS)) score += 3;
  if (hasAnyKey(obj, TITLE_KEYS)) score += 2;
  if (hasAnyKey(obj, FORM_KEYS)) score += 1;
  return score;
}

function matchesToken(obj, tokens) {
  const text = directText(obj).toLowerCase();
  return tokens.some((token) => text.includes(token));
}

function findRecord(root, tokens) {
  const lowered = tokens.map((token) => token.toLowerCase());
  const matches = collectObjects(root).filter((obj) => matchesToken(obj, lowered));
  matches.sort(
    (a, b) => scoreRecord(b) - scoreRecord(a) || directText(a).length - directText(b).length
  );
  return matches[0] ?? null;
}

function isCalendarUrl(value, suffix) {
  return typeof value === 'string' && value.includes(suffix) && /^https?:\/\//.test(value);
}

function findCalendar(payload, suffix) {
  for (const obj of collectObjects(payload)) {
    for (const value of Object.values(obj)) {
      if (isCalendarUrl(value, suffix)) return { url: value, record: obj };
    }
  }
  return null;
}

function pickTitle(record) {
  for (const key of TITLE_KEYS) {
    const value = record?.[key];
    if (typeof value === 'string' && value.trim()) return value;
  }
  return '';
}

async function resolveAlert(slug, ctx) {
  if (!Object.hasOwn(ALERTS, slug)) {
    throw fail('OBJECT_INVALID_REF', `未知提醒标识：${slug}`);
  }
  const meta = ALERTS[slug];
  const payload = await callTool('civic_stack_combos', { country: meta.country }, ctx);
  const hit = findCalendar(payload, `${slug}.ics`);
  if (!hit) throw fail('OBJECT_NOT_FOUND', `上游未返回 ${slug}.ics 日历链接`);
  const data = {
    id: slug,
    country: meta.country,
    calendar_url: hit.url,
    details: hit.record
  };
  const title = pickTitle(hit.record);
  if (title) data.title = title;
  return { type: 'alert', data };
}

async function resolveForm(code, ctx) {
  if (!Object.hasOwn(FORMS, code)) {
    throw fail('OBJECT_INVALID_REF', `未知表单代码：${code}`);
  }
  const meta = FORMS[code];
  const payload = await callTool(
    'civic_check_eligibility',
    { country: meta.country, household_context: meta.query },
    ctx
  );
  const record = findRecord(payload, meta.tokens);
  if (!record) throw fail('OBJECT_NOT_FOUND', `上游资格核对结果中未找到表单代码 ${code}`);
  return {
    type: 'form',
    data: {
      id: code,
      country: meta.country,
      official_code: meta.officialCode,
      details: record
    }
  };
}

export async function resolve(address, _options, ctx) {
  const text = String(address || '');
  const at = text.indexOf('=');
  if (at < 1) throw fail('OBJECT_INVALID_REF', '地址格式应为 alert=<slug> 或 form=<code>');
  const kind = text.slice(0, at);
  const id = text.slice(at + 1);
  if (kind === 'alert') return resolveAlert(id, ctx);
  if (kind === 'form') return resolveForm(id, ctx);
  throw fail('OBJECT_INVALID_REF', `未知对象类型：${kind}`);
}
