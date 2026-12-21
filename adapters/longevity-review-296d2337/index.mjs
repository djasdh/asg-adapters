const ADAPTER = 'longevity-review-296d2337';

const STATE_NAMES = {
  california: 'CA',
  texas: 'TX',
  florida: 'FL',
  'new york': 'NY',
  'new jersey': 'NJ',
  'rhode island': 'RI',
  illinois: 'IL',
  pennsylvania: 'PA',
  ohio: 'OH',
  georgia: 'GA',
  'north carolina': 'NC',
  washington: 'WA'
};

const US_CODES = new Set(
  'AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY DC'.split(' ')
);

const GOALS = {
  glp1: {
    match: /\bglp[- ]?1\b|semaglutide|tirzepatide/i,
    values: ['glp1', 'GLP-1']
  },
  trt: {
    match: /\btrt\b|testosterone|enclomiphene/i,
    values: ['trt', 'TRT']
  },
  nad: {
    match: /\bnad\+?\b/i,
    values: ['nad', 'NAD+']
  },
  longevity: {
    match: /longevity\s*(rx|prescription)|rapamycin|metformin|sermorelin/i,
    values: ['longevity', 'longevity-rx', 'Longevity Rx']
  }
};

function makeError(message, code) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function oneLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function isEmpty(value) {
  if (value === null || value === undefined) return true;
  if (typeof value === 'string') return value.trim() === '';
  if (Array.isArray(value)) return value.length === 0;
  if (typeof value === 'object') return Object.keys(value).length === 0;
  return false;
}

function parseContent(result) {
  if (result?.structuredContent !== undefined && result?.structuredContent !== null) {
    return result.structuredContent;
  }
  const parts = Array.isArray(result?.content) ? result.content : [];
  for (const part of parts) {
    if (part?.type !== 'text' || typeof part.text !== 'string') continue;
    const text = part.text.trim();
    if (!text) continue;
    try {
      return JSON.parse(text);
    } catch {
      return { text: part.text };
    }
  }
  return null;
}

function errorText(result) {
  const parts = Array.isArray(result?.content) ? result.content : [];
  const text = parts
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join(' ');
  return oneLine(text).slice(0, 300);
}

async function callTool(tool, args, ctx) {
  let result;
  try {
    result = await ctx.mcp.call(tool, args);
  } catch (error) {
    throw makeError(oneLine(error?.message) || '上游调用异常', 'OBJECT_UPSTREAM_ERROR');
  }
  if (result?.isError) {
    throw makeError(errorText(result) || '上游读取失败', 'OBJECT_UPSTREAM_ERROR');
  }
  const data = parseContent(result);
  if (isEmpty(data)) throw makeError('上游未返回可用数据', 'OBJECT_NOT_FOUND');
  return data;
}

function makeSnippet(data) {
  let text;
  if (typeof data === 'string') {
    text = data;
  } else if (data && typeof data === 'object' && typeof data.text === 'string' && Object.keys(data).length === 1) {
    text = data.text;
  } else {
    try {
      text = JSON.stringify(data);
    } catch {
      text = String(data);
    }
  }
  return oneLine(text).slice(0, 240) || '已读取上游数据';
}

function normalizeGoal(raw) {
  const token = String(raw).trim().toLowerCase().replace(/[_\s]+/g, '-');
  const aliases = {
    glp1: 'glp1',
    'glp-1': 'glp1',
    trt: 'trt',
    nad: 'nad',
    'nad+': 'nad',
    longevity: 'longevity',
    'longevity-rx': 'longevity',
    longevityrx: 'longevity'
  };
  const goal = aliases[token];
  if (!goal) throw makeError('未知的价格目标', 'OBJECT_INVALID_REF');
  return goal;
}

function normalizeState(raw) {
  const state = String(raw).trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(state) || !US_CODES.has(state)) {
    throw makeError('未知的美国州代码', 'OBJECT_INVALID_REF');
  }
  return state;
}

function decodeQuery(raw) {
  let query;
  try {
    query = decodeURIComponent(raw);
  } catch {
    throw makeError('证据查询词编码无效', 'OBJECT_INVALID_REF');
  }
  if (!query.trim() || query.length > 300) {
    throw makeError('证据查询词为空或过长', 'OBJECT_INVALID_REF');
  }
  return query.trim();
}

function parsePriceBody(body) {
  const match = /^([A-Za-z0-9+_-]+)(?::([A-Za-z]{2}))?$/.exec(body);
  if (!match) throw makeError('价格地址格式无效', 'OBJECT_INVALID_REF');
  return {
    goal: normalizeGoal(match[1]),
    state: match[2] ? normalizeState(match[2]) : null
  };
}

async function readReview(query, ctx) {
  const data = await callTool('lookup_longevity_evidence', { query }, ctx);
  return { type: 'review', data };
}

async function readPriceTarget(goal, state, ctx) {
  for (const value of GOALS[goal].values) {
    const args = state ? { goal: value, state } : { goal: value };
    try {
      const data = await callTool('compare_longevity_telehealth', args, ctx);
      const object = { type: 'price', data };
      if (state) {
        object.links = {
          state_profile: {
            ref: `${ADAPTER}@profile=${state}`,
            text: `${state} 州实验室准入档案`
          }
        };
      }
      return object;
    } catch (error) {
      if (value === GOALS[goal].values[GOALS[goal].values.length - 1]) throw error;
    }
  }
  throw makeError('价格读取失败', 'OBJECT_UPSTREAM_ERROR');
}

async function readProfile(state, ctx) {
  const data = await callTool('check_state_lab_access', { state }, ctx);
  return { type: 'profile', data };
}

export async function resolve(address, { signal, version }, ctx) {
  void signal;
  void version;
  const separator = address.indexOf('=');
  if (separator < 1) throw makeError('未知地址', 'OBJECT_INVALID_REF');
  const type = address.slice(0, separator);
  const body = address.slice(separator + 1);
  if (!body) throw makeError('地址缺少对象标识', 'OBJECT_INVALID_REF');

  if (type === 'review') return readReview(decodeQuery(body), ctx);
  if (type === 'price') {
    const parsed = parsePriceBody(body);
    return readPriceTarget(parsed.goal, parsed.state, ctx);
  }
  if (type === 'profile') return readProfile(normalizeState(body), ctx);
  throw makeError('未知地址类型', 'OBJECT_INVALID_REF');
}

function findState(query) {
  const lower = query.toLowerCase();
  for (const [name, code] of Object.entries(STATE_NAMES)) {
    const pattern = name.replace(/\s+/g, '\\s+');
    if (new RegExp(`\\b${pattern}\\b`).test(lower)) return code;
  }
  const codeMatch = /\b([A-Z]{2})\b/.exec(query);
  if (codeMatch && US_CODES.has(codeMatch[1])) return codeMatch[1];
  return null;
}

function findGoal(query) {
  for (const [goal, definition] of Object.entries(GOALS)) {
    if (definition.match.test(query)) return goal;
  }
  return null;
}

function classifyQuery(query) {
  const state = findState(query);
  const goal = findGoal(query);
  const wantsPrice = /cost|price|pricing|telehealth|clinic|monthly|annual|费用|价格|远程|诊所/i.test(query);
  if (goal && wantsPrice) return { kind: 'price', goal, state };

  const wantsState = /lab|test|access|legal|rule|blood|order|restrict|state|抽血|检测|准入|法规|州/i.test(query);
  if (state && (wantsState || query.split(/\s+/).length <= 2)) return { kind: 'profile', state };
  return { kind: 'review' };
}

async function searchReview(query, ctx) {
  const data = await callTool('lookup_longevity_evidence', { query }, ctx);
  return {
    ref: `${ADAPTER}@review=${encodeURIComponent(query)}`,
    text: oneLine(`Longevity Review 循证结果（${query}）：${makeSnippet(data)}`)
  };
}

async function searchPrice(goal, state, ctx) {
  let data;
  let lastError;
  for (const value of GOALS[goal].values) {
    const args = state ? { goal: value, state } : { goal: value };
    try {
      data = await callTool('compare_longevity_telehealth', args, ctx);
      break;
    } catch (error) {
      lastError = error;
    }
  }
  if (!data) throw lastError || makeError('价格读取失败', 'OBJECT_UPSTREAM_ERROR');
  const suffix = state ? `:${state}` : '';
  return {
    ref: `${ADAPTER}@price=${goal}${suffix}`,
    text: oneLine(`Longevity Review 远程医疗价格（${goal}${state ? ` / ${state}` : ''}）：${makeSnippet(data)}`)
  };
}

async function searchProfile(state, ctx) {
  const data = await callTool('check_state_lab_access', { state }, ctx);
  return {
    ref: `${ADAPTER}@profile=${state}`,
    text: oneLine(`Longevity Review 州实验室准入（${state}）：${makeSnippet(data)}`)
  };
}

async function runSearch(query, ctx) {
  const plan = classifyQuery(query);
  if (plan.kind === 'price') return searchPrice(plan.goal, plan.state, ctx);
  if (plan.kind === 'profile') return searchProfile(plan.state, ctx);
  return searchReview(query, ctx);
}

const engineName = ADAPTER;

export const engine = {
  id: `gateway.search:${engineName}`,
  group: 'gateway.search',
  name: engineName,
  displayName: 'Longevity Review 循证与价格',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: [
        'GLP-1 telehealth cost in California',
        'rapamycin evidence grade',
        'New York lab access rules'
      ]
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const startedAt = Date.now();
      const text = oneLine(query).slice(0, 300);
      if (!text) {
        return {
          ok: false,
          latencyMs: Date.now() - startedAt,
          error: { kind: 'api', message: '查询词不能为空' }
        };
      }
      try {
        const result = await runSearch(text, ctx);
        return { ok: true, latencyMs: Date.now() - startedAt, results: [result] };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - startedAt,
          error: {
            kind: 'api',
            message: oneLine(error?.message) .slice(0, 300) || '搜索失败'
          }
        };
      }
    }
  }
};
