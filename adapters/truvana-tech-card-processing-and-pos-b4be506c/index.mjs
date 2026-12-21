const TOOL = 'card_surcharge_rules';

const STATES = Object.freeze({
  AL: 'Alabama',
  AK: 'Alaska',
  AZ: 'Arizona',
  AR: 'Arkansas',
  CA: 'California',
  CO: 'Colorado',
  CT: 'Connecticut',
  DE: 'Delaware',
  DC: 'District of Columbia',
  FL: 'Florida',
  GA: 'Georgia',
  HI: 'Hawaii',
  ID: 'Idaho',
  IL: 'Illinois',
  IN: 'Indiana',
  IA: 'Iowa',
  KS: 'Kansas',
  KY: 'Kentucky',
  LA: 'Louisiana',
  ME: 'Maine',
  MD: 'Maryland',
  MA: 'Massachusetts',
  MI: 'Michigan',
  MN: 'Minnesota',
  MS: 'Mississippi',
  MO: 'Missouri',
  MT: 'Montana',
  NE: 'Nebraska',
  NV: 'Nevada',
  NH: 'New Hampshire',
  NJ: 'New Jersey',
  NM: 'New Mexico',
  NY: 'New York',
  NC: 'North Carolina',
  ND: 'North Dakota',
  OH: 'Ohio',
  OK: 'Oklahoma',
  OR: 'Oregon',
  PA: 'Pennsylvania',
  RI: 'Rhode Island',
  SC: 'South Carolina',
  SD: 'South Dakota',
  TN: 'Tennessee',
  TX: 'Texas',
  UT: 'Utah',
  VT: 'Vermont',
  VA: 'Virginia',
  WA: 'Washington',
  WV: 'West Virginia',
  WI: 'Wisconsin',
  WY: 'Wyoming'
});

const STATE_NAMES = new Map(
  Object.values(STATES).map((name) => [name.toLowerCase(), name])
);

function invalidRef(message) {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function canonicalState(raw) {
  const compact = raw.trim().replace(/\./g, '');
  if (/^[A-Za-z]{2}$/.test(compact)) return STATES[compact.toUpperCase()] ?? null;
  const cleaned = raw.trim().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ');
  return STATE_NAMES.get(cleaned.toLowerCase()) ?? null;
}

function upstreamMessage(error) {
  if (typeof error === 'string' && error) return error;
  if (error?.message) return String(error.message);
  if (Array.isArray(error?.content)) {
    const text = error.content.find(
      (part) => part?.type === 'text' && typeof part.text === 'string'
    )?.text;
    if (text) return text;
  }
  return '上游 card_surcharge_rules 调用失败';
}

function upstreamError(error) {
  const message = upstreamMessage(error);
  const code = /(not found|unknown state|unsupported state|invalid state)/i.test(message)
    ? 'OBJECT_NOT_FOUND'
    : 'UPSTREAM_ERROR';
  return Object.assign(new Error(message), { code });
}

function nonEmptyObject(value) {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.keys(value).length > 0
  );
}

function textContent(result) {
  if (!Array.isArray(result?.content)) return '';
  return result.content
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
}

function shapeResult(value, state) {
  if (nonEmptyObject(value)) return value;
  if (Array.isArray(value)) return { state, items: value };
  return { state, content: value };
}

function parseResult(result, state) {
  if (nonEmptyObject(result?.structuredContent)) return result.structuredContent;
  const text = textContent(result);
  if (!text) {
    throw Object.assign(new Error('上游返回了空响应'), {
      code: 'UPSTREAM_INVALID_RESPONSE'
    });
  }
  try {
    return shapeResult(JSON.parse(text), state);
  } catch {
    return { state, content: text };
  }
}

export async function resolve(address, { signal }, ctx) {
  const match = /^law=([A-Za-z][A-Za-z ._-]*)$/.exec(address ?? '');
  if (!match) throw invalidRef('地址必须形如 law=<美国州名或缩写>');
  const state = canonicalState(match[1]);
  if (!state) throw invalidRef(`未知的美国州名或缩写：${match[1]}`);

  let result;
  try {
    result = await ctx.mcp.call(TOOL, { state }, { signal });
  } catch (error) {
    throw upstreamError(error);
  }
  if (result?.isError) throw upstreamError(result);
  return { type: 'law', data: parseResult(result, state) };
}
