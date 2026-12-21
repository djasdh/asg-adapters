const ADAPTER = 'limelit-co-open-66b78e70';
const ENGINE_NAME = ADAPTER;
const PAGE_LIMIT = 50;
const SEARCH_CHAT_LIMIT = 100;
const METRICS = new Set(['visibility', 'sov', 'position']);

function invalidRef(message = '未知地址') {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function notFound(message) {
  return Object.assign(new Error(message), { code: 'OBJECT_NOT_FOUND' });
}

function refOf(type, value) {
  return `${ADAPTER}@${type}=${value}`;
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function errorText(result) {
  const text = result?.content?.[0]?.text;
  return typeof text === 'string' ? text : '';
}

function payloadOf(result) {
  if (isRecord(result?.structuredContent)) return result.structuredContent;
  const text = result?.content?.[0]?.text;
  if (typeof text !== 'string') return null;
  try {
    const parsed = JSON.parse(text);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function classifyError(text) {
  const lower = text.toLowerCase();
  if (/no answer with id|no target|not found/.test(lower)) return 'OBJECT_NOT_FOUND';
  if (/auth|unauthor|token|credential|forbidden/.test(lower)) return 'OBJECT_AUTH_REQUIRED';
  return 'OBJECT_UPSTREAM_ERROR';
}

async function callTool(ctx, name, args = {}) {
  const res = await ctx.mcp.call(name, args);
  if (res?.isError) {
    const text = errorText(res);
    throw Object.assign(new Error(`${name} 调用失败：${text || '未知错误'}`), { code: classifyError(text) });
  }
  const data = payloadOf(res);
  if (!data) throw Object.assign(new Error(`${name} 返回无法解析`), { code: 'OBJECT_UPSTREAM_ERROR' });
  return data;
}

function requireArray(value, tool, key) {
  if (!Array.isArray(value)) {
    throw Object.assign(new Error(`${tool} 返回缺少 ${key} 数组`), { code: 'OBJECT_UPSTREAM_ERROR' });
  }
  return value;
}

async function rowsOf(ctx, tool, args, key) {
  const data = await callTool(ctx, tool, args);
  return requireArray(data[key], tool, key);
}

function parseAddress(address) {
  const raw = String(address ?? '').trim();
  const body = raw.startsWith(`${ADAPTER}@`) ? raw.slice(ADAPTER.length + 1) : raw;
  const eq = body.indexOf('=');
  if (eq < 1) throw invalidRef();
  return { type: body.slice(0, eq), value: body.slice(eq + 1) };
}

function parseDigits(text) {
  return /^\d+$/.test(text) ? Number(text) : NaN;
}

function positiveId(text) {
  const n = parseDigits(text);
  if (!Number.isSafeInteger(n) || n < 1) throw invalidRef('地址中的 ID 必须是正整数');
  return n;
}

function optionalPositiveId(value) {
  if (!value) return null;
  return positiveId(value);
}

function dayWindow(text, max) {
  const n = parseDigits(text);
  if (!Number.isSafeInteger(n) || n < 1 || n > max) throw invalidRef(`窗口天数必须在 1 到 ${max} 之间`);
  return n;
}

function nonNegativeInt(value, fallback) {
  if (value === null || value === '') return fallback;
  const n = parseDigits(value);
  if (!Number.isSafeInteger(n) || n < 0) throw invalidRef('offset 必须是非负整数');
  return n;
}

function decodeValue(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    throw invalidRef('地址编码无效');
  }
}

function oneLine(value, max = 160) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  if (text.length <= max) return text;
  return `${text.slice(0, max - 1)}…`;
}

function idOf(row) {
  const id = Number(row?.id);
  if (!Number.isSafeInteger(id) || id < 1) return null;
  return id;
}

function competitorDomain(row) {
  const domain = String(row?.domain ?? '').trim();
  if (!domain || !/^[A-Za-z0-9._-]+$/.test(domain)) return '';
  return domain;
}

function answerCard(row) {
  const meta = [row.engine, row.model, row.status].filter(Boolean).join('/');
  const prompt = oneLine(row.prompt, 60);
  const preview = oneLine(row.preview, 100);
  const parts = [`回答 #${row.id}`];
  if (meta) parts.push(meta);
  if (prompt) parts.push(`问：${prompt}`);
  if (preview) parts.push(`答：${preview}`);
  return oneLine(parts.join(' · '), 240);
}

function answerItem(row) {
  const id = idOf(row);
  if (!id) return null;
  return { ref: refOf('answer', String(id)), text: answerCard(row) };
}

function promptCard(row) {
  const meta = [row.category, row.branded ? 'branded' : '', row.is_active === false ? '停用' : ''].filter(Boolean).join(' · ');
  const head = `提示词 #${row.id} · ${row.text ?? ''}`;
  return oneLine(meta ? `${head} · ${meta}` : head, 240);
}

function promptItem(row) {
  const id = idOf(row);
  if (!id) return null;
  return { ref: refOf('prompt', String(id)), text: promptCard(row) };
}

function competitorItem(row) {
  const domain = competitorDomain(row);
  if (!domain) return null;
  const name = String(row?.name ?? '').trim() || domain;
  return { ref: refOf('competitor', domain), text: oneLine(`竞争者 ${name} · ${domain}`, 240) };
}

function targetItem(row) {
  const spec = String(row?.target ?? '').trim();
  if (!spec) return null;
  const detail = [row.engine, row.provider, row.model].filter(Boolean).join('/');
  const suffix = [detail, row.access, row.enabled === false ? '停用' : ''].filter(Boolean).join(' · ');
  return { ref: refOf('target', spec), text: oneLine(`目标 ${spec}${suffix ? ` · ${suffix}` : ''}`, 240) };
}

function answerLinks(data) {
  const links = {};
  const promptId = Number(data.prompt_id);
  if (Number.isSafeInteger(promptId) && promptId > 0) {
    links.prompt = {
      ref: refOf('prompt', String(promptId)),
      text: oneLine(data.prompt, 80) || `提示词 ${promptId}`,
    };
    links.answers = {
      ref: refOf('collection', `answers?prompt_id=${promptId}`),
      text: '该提示词的回答列表',
    };
  }
  if (typeof data.target === 'string' && data.target) {
    links.target = { ref: refOf('target', data.target), text: data.target };
  }
  return Object.keys(links).length ? links : undefined;
}

async function resolveAnswer(value, _options, ctx) {
  const id = positiveId(value);
  const data = await callTool(ctx, 'get_chat', { id });
  if (Number(data.id) !== id) throw notFound(`未找到回答 ${id}`);
  return { type: 'answer', data, links: answerLinks(data) };
}

async function resolvePrompt(value, _options, ctx) {
  const id = positiveId(value);
  const rows = await rowsOf(ctx, 'list_prompts', { include_inactive: true }, 'prompts');
  const row = rows.find(item => Number(item?.id) === id);
  if (!row) throw notFound(`未找到提示词 ${id}`);
  return {
    type: 'prompt',
    data: row,
    links: {
      answers: { ref: refOf('collection', `answers?prompt_id=${id}`), text: '该提示词的回答列表' },
    },
  };
}

async function resolveCompetitor(value, _options, ctx) {
  const domain = decodeValue(value).trim().toLowerCase();
  if (!/^[a-z0-9._-]+$/.test(domain)) throw invalidRef('竞争者地址应为域名');
  const rows = await rowsOf(ctx, 'list_competitors', {}, 'competitors');
  const row = rows.find(item => String(item?.domain ?? '').toLowerCase() === domain);
  if (!row) throw notFound(`未找到竞争者 ${domain}`);
  return {
    type: 'competitor',
    data: row,
    links: { overview: { ref: refOf('overview', '30'), text: '近 30 天概览与排名' } },
  };
}

async function resolveTarget(value, _options, ctx) {
  const spec = decodeValue(value).trim();
  if (!spec) throw invalidRef('目标地址不能为空');
  const rows = await rowsOf(ctx, 'list_targets', {}, 'targets');
  const row = rows.find(item => item?.target === spec);
  if (!row) throw notFound(`未找到目标 ${spec}`);
  const query = new URLSearchParams({ target: spec }).toString();
  return {
    type: 'target',
    data: row,
    links: {
      answers: { ref: refOf('collection', `answers?${query}`), text: '该目标的回答列表' },
      matrix: { ref: refOf('matrix', 'visibility'), text: '提示词与目标可见性矩阵' },
    },
  };
}

async function resolveSource(value, _options, ctx) {
  const host = decodeValue(value).trim().toLowerCase();
  if (!/^[a-z0-9.-]+$/.test(host)) throw invalidRef('来源地址应为裸主机名，例如 otterly.ai');
  const data = await callTool(ctx, 'list_source_urls', { value: host });
  const urls = requireArray(data.urls, 'list_source_urls', 'urls');
  return { type: 'source', data: { ...data, site: data.site || host, urls } };
}

async function resolveOverview(value, _options, ctx) {
  const days = dayWindow(value, 365);
  const data = await callTool(ctx, 'get_overview_kpis', { days });
  return { type: 'overview', data };
}

async function resolveHistory(value, _options, ctx) {
  const days = dayWindow(value, 366);
  const data = await callTool(ctx, 'get_kpi_history', { days });
  return { type: 'history', data };
}

async function resolveMatrix(value, _options, ctx) {
  const metric = decodeValue(value).trim();
  if (!METRICS.has(metric)) throw invalidRef('metric 只能是 visibility、sov 或 position');
  const data = await callTool(ctx, 'get_matrix', { metric });
  return { type: 'matrix', data };
}

async function resolveProperty(value, _options, ctx) {
  if (value !== 'active') throw invalidRef('属性地址只支持 property=active');
  const data = await callTool(ctx, 'get_active_property', {});
  return { type: 'property', data };
}

function totalOf(raw, offset, count) {
  const total = Number(raw);
  if (Number.isSafeInteger(total) && total >= 0) return total;
  return offset + count;
}

function pageLinks(params, offset, count, total) {
  const links = {};
  if (offset > 0) {
    const prev = new URLSearchParams(params);
    prev.set('offset', String(Math.max(0, offset - PAGE_LIMIT)));
    links.prev = { ref: refOf('collection', `answers?${prev.toString()}`), text: '上一页回答' };
  }
  if (count > 0 && offset + count < total) {
    const next = new URLSearchParams(params);
    next.set('offset', String(offset + count));
    links.next = { ref: refOf('collection', `answers?${next.toString()}`), text: '下一页回答' };
  }
  return links;
}

async function answersPage(params, ctx) {
  const offset = nonNegativeInt(params.get('offset'), 0);
  const args = { limit: PAGE_LIMIT, offset };
  const promptId = optionalPositiveId(params.get('prompt_id'));
  if (promptId) args.prompt_id = promptId;
  const target = params.get('target');
  if (target) args.target = target;
  const data = await callTool(ctx, 'list_chats', args);
  const rows = requireArray(data.chats, 'list_chats', 'chats');
  const total = totalOf(data.total, offset, rows.length);
  const items = rows.map(answerItem).filter(Boolean);
  const links = pageLinks(params, offset, rows.length, total);
  return { data: { kind: 'answers', offset, limit: PAGE_LIMIT, total, items }, links };
}

async function promptsPage(_params, ctx) {
  const rows = await rowsOf(ctx, 'list_prompts', { include_inactive: true }, 'prompts');
  return { data: { kind: 'prompts', items: rows.map(promptItem).filter(Boolean) }, links: {} };
}

async function competitorsPage(_params, ctx) {
  const rows = await rowsOf(ctx, 'list_competitors', {}, 'competitors');
  return { data: { kind: 'competitors', items: rows.map(competitorItem).filter(Boolean) }, links: {} };
}

async function targetsPage(_params, ctx) {
  const rows = await rowsOf(ctx, 'list_targets', {}, 'targets');
  return { data: { kind: 'targets', items: rows.map(targetItem).filter(Boolean) }, links: {} };
}

const COLLECTION_KINDS = {
  answers: answersPage,
  prompts: promptsPage,
  competitors: competitorsPage,
  targets: targetsPage,
};

async function resolveCollection(value, _options, ctx) {
  const cut = value.indexOf('?');
  const kind = cut < 0 ? value : value.slice(0, cut);
  const query = cut < 0 ? '' : value.slice(cut + 1);
  const load = COLLECTION_KINDS[kind];
  if (!load) throw invalidRef(`未知集合类型：${kind}`);
  const params = new URLSearchParams(query);
  const page = await load(params, ctx);
  return { type: 'collection', data: page.data, links: page.links };
}

const RESOLVERS = {
  answer: resolveAnswer,
  prompt: resolvePrompt,
  competitor: resolveCompetitor,
  target: resolveTarget,
  source: resolveSource,
  overview: resolveOverview,
  history: resolveHistory,
  matrix: resolveMatrix,
  property: resolveProperty,
  collection: resolveCollection,
};

export async function resolve(address, options = {}, ctx) {
  if (options?.signal?.aborted) throw Object.assign(new Error('读取已取消'), { code: 'OBJECT_ABORTED' });
  const { type, value } = parseAddress(address);
  const handler = RESOLVERS[type];
  if (!handler) throw invalidRef(`未知对象类型：${type}`);
  return handler(value, options, ctx);
}

function promptHit(row) {
  const id = idOf(row);
  if (!id) return null;
  const meta = [row.category, row.branded ? 'branded' : '', row.is_active === false ? '停用' : ''].filter(Boolean).join(' · ');
  const title = oneLine(row.text, 100);
  return {
    ref: refOf('prompt', String(id)),
    text: `[提示词 #${id}] ${title}${meta ? `（${meta}）` : ''}`,
    hay: [row.text, row.category].filter(Boolean).join(' '),
  };
}

function answerHit(row) {
  const item = answerItem(row);
  if (!item) return null;
  return {
    ref: item.ref,
    text: item.text,
    hay: [row.prompt, row.preview, row.engine, row.model, row.target, row.status].filter(Boolean).join(' '),
  };
}

function competitorHit(row) {
  const item = competitorItem(row);
  if (!item) return null;
  return { ref: item.ref, text: item.text, hay: `${row.name ?? ''} ${row.domain ?? ''}` };
}

function targetHit(row) {
  const item = targetItem(row);
  if (!item) return null;
  return {
    ref: item.ref,
    text: item.text,
    hay: [row.target, row.engine, row.provider, row.model, row.access].filter(Boolean).join(' '),
  };
}

function sourceHit(row) {
  const site = String(row?.site ?? '').trim();
  if (!site || !/^[A-Za-z0-9.-]+$/.test(site)) return null;
  const meta = [row.source_type, `引用 ${row.citations ?? 0}`, `回答 ${row.answers ?? 0}`].filter(Boolean).join(' · ');
  return {
    ref: refOf('source', site),
    text: oneLine(`[来源] ${site} · ${meta}`, 240),
    hay: `${site} ${row.source_type ?? ''}`,
  };
}

function addHits(hits, tokens, rows, toHit) {
  for (const row of rows) {
    const hit = toHit(row);
    if (!hit) continue;
    const hay = hit.hay.toLowerCase();
    const matched = tokens.filter(token => hay.includes(token)).length;
    if (matched === 0) continue;
    hits.push({ ref: hit.ref, text: oneLine(hit.text, 240), score: matched / tokens.length, order: hits.length });
  }
}

function normalizeQuery(query) {
  const text = String(query ?? '').trim();
  if (!text) throw new Error('查询不能为空');
  return text.toLowerCase().split(/\s+/).filter(Boolean);
}

function recallLimit(raw) {
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 1) return 10;
  return Math.min(Math.floor(n), 100);
}

function rankHits(hits, limit) {
  return hits
    .sort((a, b) => b.score - a.score || a.order - b.order)
    .slice(0, limit)
    .map(hit => ({ ref: hit.ref, text: hit.text }));
}

async function runSearch(query, options, ctx) {
  if (options?.signal?.aborted) throw new Error('搜索已取消');
  const tokens = normalizeQuery(query);
  const fetched = await Promise.all([
    rowsOf(ctx, 'list_prompts', { include_inactive: true }, 'prompts'),
    rowsOf(ctx, 'list_chats', { limit: SEARCH_CHAT_LIMIT }, 'chats'),
    rowsOf(ctx, 'list_competitors', {}, 'competitors'),
    rowsOf(ctx, 'list_targets', {}, 'targets'),
    rowsOf(ctx, 'list_top_sources', { days: 30, limit: 50 }, 'sources'),
  ]);
  const buckets = [
    [fetched[0], promptHit],
    [fetched[1], answerHit],
    [fetched[2], competitorHit],
    [fetched[3], targetHit],
    [fetched[4], sourceHit],
  ];
  const hits = [];
  for (const [rows, toHit] of buckets) addHits(hits, tokens, rows, toHit);
  return rankHits(hits, recallLimit(options?.recallLimit));
}

export const engine = {
  id: `gateway.search:${ENGINE_NAME}`,
  group: 'gateway.search',
  name: ENGINE_NAME,
  displayName: 'Limelit Open AI 可见性',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: ['best widget tools', 'gpu cloud pricing'],
  }],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const results = await runSearch(query, options, ctx);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (err) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: err?.message ? err.message : String(err) },
        };
      }
    },
  },
};
