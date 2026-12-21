const ADAPTER_ID = 'com-prominara-prominara-f42a3c30';
const TOOL = 'prominara_list_sites';
const LIST_REF = `${ADAPTER_ID}@sites=all`;

function present(value) {
  return value !== undefined && value !== null && String(value).trim() !== '';
}

function authLike(message) {
  return /auth|oauth|unauthor|401|403|sign.?in|login/i.test(message);
}

function upstreamError(action, cause) {
  const detail = cause && cause.message ? String(cause.message) : '未知错误';
  const code = authLike(detail) ? 'OBJECT_AUTH_REQUIRED' : 'UPSTREAM_ERROR';
  return Object.assign(new Error(`${action}：${detail}`), { code, cause });
}

function contentText(result) {
  const blocks = Array.isArray(result && result.content) ? result.content : [];
  return blocks
    .map((block) => (block && typeof block.text === 'string' ? block.text : ''))
    .filter(Boolean)
    .join('\n');
}

function readPayload(result) {
  if (result && result.isError) {
    const detail = contentText(result);
    if (detail) throw new Error(detail);
    throw new Error('上游工具返回错误');
  }
  if (result && result.structuredContent != null) return result.structuredContent;
  const text = contentText(result);
  if (!text) throw new Error('上游未返回内容');
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('上游返回内容不是 JSON');
  }
}

function extractSites(payload) {
  if (Array.isArray(payload)) return payload;
  if (payload && typeof payload === 'object') {
    for (const key of ['sites', 'items', 'results', 'data']) {
      if (Array.isArray(payload[key])) return payload[key];
    }
  }
  throw new Error('上游响应缺少站点列表');
}

function identitiesOf(site) {
  if (!site || typeof site !== 'object') return [];
  const fields = ['id', 'site_id', 'siteId', 'domain', 'slug'];
  const values = [];
  for (const field of fields) {
    const value = site[field];
    if (present(value)) values.push(String(value).trim().toLowerCase());
  }
  return values;
}

function keyOf(site) {
  const identities = identitiesOf(site);
  return identities.length > 0 ? identities[0] : null;
}

function labelOf(site) {
  for (const field of ['name', 'title', 'domain', 'site_name']) {
    const value = site && site[field];
    if (present(value)) return String(value).trim();
  }
  return keyOf(site) ?? '未命名站点';
}

function siteRef(site) {
  return `${ADAPTER_ID}@site=${encodeURIComponent(keyOf(site))}`;
}

function oneLine(value) {
  return String(value).replace(/\s+/g, ' ').trim();
}

function searchText(site) {
  let raw;
  try {
    raw = JSON.stringify(site);
  } catch {
    raw = String(site);
  }
  return oneLine(`${labelOf(site)} (${keyOf(site)}) ${raw}`).slice(0, 800);
}

async function loadSites(ctx, signal) {
  let result;
  try {
    result = await ctx.mcp.call(TOOL, {}, { signal });
  } catch (error) {
    throw upstreamError('读取站点列表失败', error);
  }
  try {
    return extractSites(readPayload(result));
  } catch (error) {
    throw upstreamError('读取站点列表失败', error);
  }
}

function findSite(sites, key) {
  for (const site of sites) {
    if (identitiesOf(site).includes(key)) return site;
  }
  return null;
}

function collectionOf(sites) {
  const items = [];
  for (const site of sites) {
    if (!keyOf(site)) continue;
    items.push({ ref: siteRef(site), text: labelOf(site) });
  }
  return { type: 'site-list', data: { items } };
}

function invalidRef() {
  return Object.assign(new Error('未知地址'), { code: 'OBJECT_INVALID_REF' });
}

async function resolveSite(key, signal, ctx) {
  const sites = await loadSites(ctx, signal);
  const site = findSite(sites, key);
  if (!site) {
    throw Object.assign(new Error('站点不存在'), { code: 'OBJECT_NOT_FOUND' });
  }
  return {
    type: 'site',
    data: site,
    links: {
      'site-list': { ref: LIST_REF, text: '全部站点' }
    }
  };
}

export async function resolve(address, { signal }, ctx) {
  if (address === 'sites=all') {
    return collectionOf(await loadSites(ctx, signal));
  }
  const match = /^site=(.+)$/.exec(address);
  if (!match) throw invalidRef();
  let key;
  try {
    key = decodeURIComponent(match[1]).trim().toLowerCase();
  } catch {
    throw invalidRef();
  }
  return resolveSite(key, signal, ctx);
}

function limitOf(options) {
  const value = Number(options && options.recallLimit);
  if (Number.isFinite(value) && value > 0) {
    return Math.min(Math.floor(value), 100);
  }
  return 20;
}

function scoreOf(haystack, tokens) {
  let score = 0;
  for (const token of tokens) {
    score += haystack.split(token).length - 1;
  }
  return score;
}

function rankSites(sites, tokens) {
  const ranked = [];
  for (const site of sites) {
    if (!keyOf(site)) continue;
    const haystack = JSON.stringify(site).toLowerCase();
    if (!tokens.every((token) => haystack.includes(token))) continue;
    ranked.push({ site, score: scoreOf(haystack, tokens) });
  }
  ranked.sort((a, b) => b.score - a.score);
  return ranked;
}

export const engine = {
  id: 'gateway.search:prominara',
  group: 'gateway.search',
  name: 'prominara',
  displayName: 'Prominara 站点搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['prominara']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const sites = await loadSites(ctx, options && options.signal);
        const text = String(query ?? '').trim().toLowerCase();
        const tokens = text.split(/\s+/).filter(Boolean);
        const ranked = rankSites(sites, tokens);
        const results = ranked
          .slice(0, limitOf(options))
          .map(({ site }) => ({ ref: siteRef(site), text: searchText(site) }));
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: {
            kind: 'api',
            message: error && error.message ? error.message : '搜索失败'
          }
        };
      }
    }
  }
};
