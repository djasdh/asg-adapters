const ATS_PATTERN = /^(greenhouse|lever|ashby):([A-Za-z0-9_.-]+)$/;

function fail(message, code) {
  return Object.assign(new Error(message), { code });
}

function invalid(message = '地址格式无效') {
  return fail(message, 'OBJECT_INVALID_REF');
}

function contentText(result) {
  const parts = result?.content;
  if (!Array.isArray(parts)) return '';
  return parts
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
}

function looksLikeAuth(message) {
  return /unauthori[sz]ed|forbidden|invalid token|apify api token|\b401\b|\b403\b/i.test(message);
}

function throwUpstream(tool, message) {
  const code = looksLikeAuth(message) ? 'OBJECT_AUTH_REQUIRED' : 'OBJECT_UPSTREAM_ERROR';
  throw fail(`上游工具 ${tool} 失败：${message}`, code);
}

async function callUpstream(ctx, tool, args) {
  let result;
  try {
    result = await ctx.mcp.call(tool, args);
  } catch (error) {
    throwUpstream(tool, error?.message || String(error));
  }
  if (result?.isError) {
    throwUpstream(tool, contentText(result) || '上游返回 isError');
  }
  return result;
}

function tryJson(text) {
  const candidates = [text];
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  if (fence) candidates.push(fence[1]);
  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate.trim());
    } catch {
      // 继续尝试下一种文本形式
    }
  }
  return undefined;
}

function tryJsonLines(text) {
  const rows = [];
  for (const line of text.split(/\r?\n/)) {
    const candidate = line.trim().replace(/^[-*]\s+/, '');
    if (!candidate.startsWith('{') || !candidate.endsWith('}')) continue;
    try {
      const value = JSON.parse(candidate);
      if (value && typeof value === 'object') rows.push(value);
    } catch {
      // 跳过非 JSON 行
    }
  }
  return rows.length ? rows : undefined;
}

function interpret(value) {
  if (Array.isArray(value)) return { items: value };
  if (value && typeof value === 'object' && Array.isArray(value.items)) {
    return { items: value.items };
  }
  if (value === undefined || value === null) return { items: null, text: '' };
  return { items: null, text: JSON.stringify(value) };
}

function extract(result, tool) {
  if (result?.structuredContent !== undefined && result.structuredContent !== null) {
    return interpret(result.structuredContent);
  }
  const text = contentText(result);
  if (!text) throwUpstream(tool, '响应中没有可读文本');
  const parsed = tryJson(text) ?? tryJsonLines(text);
  if (parsed !== undefined) return interpret(parsed);
  return { items: null, text };
}

function withList(base, key, extracted) {
  const data = { ...base };
  if (Array.isArray(extracted.items)) data[key] = extracted.items;
  else if (extracted.text) data.text = extracted.text;
  return data;
}

function normalizeUrl(raw, label) {
  const value = String(raw ?? '').trim();
  if (!value) throw invalid(`${label} 不能为空`);
  const candidate = /^https?:\/\//i.test(value) ? value : `https://${value}`;
  let url;
  try {
    url = new URL(candidate);
  } catch {
    throw invalid(`${label} 不是有效 URL`);
  }
  if (!/^https?:$/.test(url.protocol) || !url.hostname.includes('.')) {
    throw invalid(`${label} 必须是带域名的 http(s) 地址`);
  }
  return url.href.replace(/\/$/, '');
}

async function resolveCompany(value, ctx) {
  const match = ATS_PATTERN.exec(value);
  if (!match) {
    throw invalid('company 地址格式应为 greenhouse:<board>、lever:<board> 或 ashby:<board>');
  }
  const [, ats, board] = match;
  const company = `${ats}:${board}`;
  const result = await callUpstream(ctx, 'search_company_jobs', {
    companies: [company],
    maxJobs: 200,
  });
  const extracted = extract(result, 'search_company_jobs');
  return { type: 'company', data: withList({ company, ats, board }, 'jobs', extracted) };
}

async function resolvePrice(value, ctx) {
  const shop = normalizeUrl(value, 'price');
  const result = await callUpstream(ctx, 'check_shop_prices', {
    shops: [shop],
    maxProductsPerShop: 250,
  });
  const extracted = extract(result, 'check_shop_prices');
  const domain = new URL(shop).hostname;
  return { type: 'price', data: withList({ shop, domain }, 'products', extracted) };
}

async function resolveFeed(value, ctx) {
  const feed = normalizeUrl(value, 'rss-feed');
  const result = await callUpstream(ctx, 'read_news_feeds', {
    feeds: [feed],
    maxArticles: 100,
  });
  const extracted = extract(result, 'read_news_feeds');
  return { type: 'rss-feed', data: withList({ feed }, 'articles', extracted) };
}

const RESOLVERS = new Map([
  ['company', resolveCompany],
  ['price', resolvePrice],
  ['rss-feed', resolveFeed],
]);

export async function resolve(address, _options, ctx) {
  if (typeof address !== 'string') throw invalid();
  const separator = address.indexOf('=');
  if (separator < 1) throw invalid();
  const type = address.slice(0, separator);
  const value = address.slice(separator + 1);
  const resolver = RESOLVERS.get(type);
  if (!resolver || !value) throw invalid(`不支持的地址类型：${type}`);
  return resolver(value, ctx);
}
