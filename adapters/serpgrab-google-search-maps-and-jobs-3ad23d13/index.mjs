const ADAPTER_ID = 'serpgrab-google-search-maps-and-jobs-3ad23d13';
const WEB_SOURCE = 'serpgrab_google_web';
const MAPS_SOURCE = 'serpgrab_google_maps';
const TIMES = ['hour', 'day', 'week', 'month', 'year'];

function fail(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

function invalid(message) {
  return fail('OBJECT_INVALID_REF', message);
}

function optionalText(raw) {
  if (raw === null || raw === undefined) return undefined;
  const value = String(raw).trim();
  return value === '' ? undefined : value;
}

function parseCountry(raw) {
  const value = (raw === null || raw === undefined || raw === '' ? 'us' : String(raw)).toLowerCase();
  if (!/^[a-z]{2}$/.test(value)) throw invalid('country 必须是两位小写字母代码');
  return value;
}

function parseLanguage(raw) {
  const value = (raw === null || raw === undefined || raw === '' ? 'en' : String(raw)).toLowerCase();
  if (!/^[a-z]{2}$/.test(value)) throw invalid('language 必须是两位小写字母代码');
  return value;
}

function parsePositiveInt(raw, fallback, max, label) {
  if (raw === null || raw === undefined || raw === '') return fallback;
  const text = String(raw);
  if (!/^[1-9]\d*$/.test(text)) throw invalid(`${label} 必须是正整数`);
  const value = Number(text);
  if (!Number.isSafeInteger(value) || (max !== undefined && value > max)) {
    throw invalid(`${label} 超出允许范围`);
  }
  return value;
}

function parseWebParams(params) {
  const query = String(params.get('query') || '').trim();
  if (!query) throw invalid('query 不能为空');
  const pages = parsePositiveInt(params.get('pages'), 1, 3, 'pages');
  const country = parseCountry(params.get('country'));
  const language = parseLanguage(params.get('language'));
  const location = optionalText(params.get('location'));
  const time = optionalText(params.get('time'));
  if (time && !TIMES.includes(time)) throw invalid('time 必须是 hour、day、week、month 或 year');
  return { query, pages, country, language, location, time };
}

function parseMapsParams(params) {
  const query = String(params.get('query') || '').trim();
  if (!query) throw invalid('query 不能为空');
  const page = parsePositiveInt(params.get('page'), 1, undefined, 'page');
  const country = parseCountry(params.get('country'));
  const language = parseLanguage(params.get('language'));
  const ll = optionalText(params.get('ll'));
  if (ll && !/^@-?\d+(\.\d+)?,-?\d+(\.\d+)?,\d+(\.\d+)?z$/.test(ll)) {
    throw invalid('ll 必须形如 @latitude,longitude,zoomz');
  }
  return { query, page, country, language, ll };
}

function buildWebAddress(spec) {
  const params = new URLSearchParams();
  params.set('query', spec.query);
  if (spec.pages !== 1) params.set('pages', String(spec.pages));
  if (spec.country !== 'us') params.set('country', spec.country);
  if (spec.language !== 'en') params.set('language', spec.language);
  if (spec.location) params.set('location', spec.location);
  if (spec.time) params.set('time', spec.time);
  return `${ADAPTER_ID}@web=${params.toString()}`;
}

function webRequest(spec) {
  const args = {
    query: spec.query,
    pages: spec.pages,
    country: spec.country,
    language: spec.language,
  };
  const data = {
    query: spec.query,
    pages: spec.pages,
    country: spec.country,
    language: spec.language,
  };
  if (spec.location) {
    args.location = spec.location;
    data.location = spec.location;
  }
  if (spec.time) {
    args.time = spec.time;
    data.time = spec.time;
  }
  return { type: 'web_search', source: WEB_SOURCE, args, data };
}

function mapsRequest(spec) {
  const args = {
    query: spec.query,
    page: spec.page,
    country: spec.country,
    language: spec.language,
  };
  const data = {
    query: spec.query,
    page: spec.page,
    country: spec.country,
    language: spec.language,
  };
  if (spec.ll) {
    args.ll = spec.ll;
    data.ll = spec.ll;
  }
  return { type: 'maps_search', source: MAPS_SOURCE, args, data };
}

function parseAddress(address) {
  if (typeof address !== 'string') throw invalid('地址必须是字符串');
  if (address.startsWith('web=')) return webRequest(parseWebParams(new URLSearchParams(address.slice(4))));
  if (address.startsWith('maps=')) return mapsRequest(parseMapsParams(new URLSearchParams(address.slice(5))));
  throw invalid('未知地址，应为 web=... 或 maps=...');
}

function extractText(result) {
  if (!result || typeof result !== 'object') return '';
  const structured = result.structuredContent;
  if (typeof structured === 'string' && structured.trim()) return structured.trim();
  if (structured && typeof structured === 'object') return JSON.stringify(structured);
  if (!Array.isArray(result.content)) return '';
  return result.content
    .filter((item) => item && item.type === 'text' && typeof item.text === 'string')
    .map((item) => item.text)
    .join('\n')
    .trim();
}

function isAuthError(message) {
  return /(api[- ]?key|unauthori[sz]ed|forbidden|payment|required|x402|401|402|403|credential|sign ?up)/i.test(message);
}

async function callUpstream(ctx, source, args) {
  const result = await ctx.mcp.call(source, args);
  const text = extractText(result);
  if (result && result.isError) {
    const message = text || '上游返回错误';
    throw fail(isAuthError(message) ? 'OBJECT_AUTH_REQUIRED' : 'UPSTREAM_ERROR', message);
  }
  if (!text) throw fail('UPSTREAM_ERROR', '上游未返回文本结果');
  return text;
}

export async function resolve(address, _meta, ctx) {
  const request = parseAddress(address);
  const text = await callUpstream(ctx, request.source, request.args);
  return { type: request.type, data: { ...request.data, text } };
}

async function runSearch(query, _options, ctx) {
  const started = Date.now();
  try {
    const textQuery = String(query === null || query === undefined ? '' : query).trim();
    if (!textQuery) throw invalid('query 不能为空');
    const params = new URLSearchParams();
    params.set('query', textQuery);
    const spec = parseWebParams(params);
    const text = await callUpstream(ctx, WEB_SOURCE, webRequest(spec).args);
    const line = `Google 搜索「${spec.query}」：${text}`.replace(/\s+/g, ' ').trim();
    return {
      ok: true,
      latencyMs: Date.now() - started,
      results: [{ ref: buildWebAddress(spec), text: line }],
    };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      error: { kind: 'api', message: err && err.message ? err.message : '搜索失败' },
    };
  }
}

export const engine = {
  id: `gateway.search:${ADAPTER_ID}`,
  group: 'gateway.search',
  name: 'serpgrab-google',
  displayName: 'serpgrab Google 搜索与地图',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['pizza in austin tx', 'node.js mcp server', '2026 年新能源汽车销量'],
    },
  ],
  runtime: { kind: 'search', search: runSearch },
};
