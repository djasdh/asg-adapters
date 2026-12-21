const ADAPTER = 'carbon-93145a0b';
const COMPONENT_TYPES = { react: 'React', 'web-components': 'Web Components' };
const FRAMEWORKS = 'react|angular|vue|svelte|vanilla|html';
const CHART_TYPES = 'bar|line|pie|donut|area|scatter|bubble|combo|radar|treemap|heatmap|gauge|meter';
const CHART_PATTERN = new RegExp(`^carbon=chart/(${FRAMEWORKS})/(${CHART_TYPES})(?:/([A-Za-z0-9._-]+))?$`);

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function oneLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function responseText(res) {
  if (!Array.isArray(res?.content)) return '';
  return res.content
    .filter((item) => item && item.type === 'text' && typeof item.text === 'string')
    .map((item) => item.text)
    .join('\n');
}

function toolError(res) {
  const text = responseText(res);
  const authLike = /unauthori[sz]ed|authentication|login|oauth|ibmid|401|登录|鉴权/i.test(text);
  return fail(authLike ? 'OBJECT_AUTH_REQUIRED' : 'UPSTREAM_ERROR', oneLine(text) || '上游工具返回错误');
}

function readToolResult(res) {
  if (res?.isError) throw toolError(res);
  if (res?.structuredContent && typeof res.structuredContent === 'object') return res.structuredContent;
  const text = responseText(res);
  if (!text) throw fail('UPSTREAM_ERROR', '上游未返回可解析内容');
  try {
    return JSON.parse(text);
  } catch {
    throw fail('UPSTREAM_ERROR', '上游返回内容不是合法 JSON');
  }
}

async function callUpstream(ctx, tool, args) {
  let res;
  try {
    res = await ctx.mcp.call(tool, args);
  } catch (error) {
    throw fail('UPSTREAM_ERROR', `调用 ${tool} 失败：${oneLine(error?.message || error)}`);
  }
  return readToolResult(res);
}

function extractResults(data) {
  if (Array.isArray(data)) return data;
  if (Array.isArray(data?.results)) return data.results;
  return [];
}

function componentRef(hit) {
  const id = hit?.component_id;
  const kind = Object.keys(COMPONENT_TYPES).find((key) => COMPONENT_TYPES[key] === hit?.component_type);
  if (!kind || !id || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id)) return null;
  return `${ADAPTER}@carbon=${kind}/${id}`;
}

function describeComponent(hit) {
  const name = oneLine(hit?.component_name || hit?.component_id || '未命名组件');
  const type = oneLine(hit?.component_type || '');
  const description = hit?.description ? `：${oneLine(hit.description)}` : '';
  return `${name}（${type}）${description}`;
}

async function resolveComponent(kind, id, ctx) {
  const componentType = COMPONENT_TYPES[kind];
  const args = {
    query: id,
    size: 2,
    filters: { component_id: id, component_type: componentType }
  };
  const data = await callUpstream(ctx, 'carbon_code_search', args);
  const hit = extractResults(data).find(
    (item) => item?.component_id === id && item?.component_type === componentType
  );
  if (!hit) throw fail('OBJECT_NOT_FOUND', `未找到 ${componentType} 组件 ${id}`);
  return { type: 'carbon', data: hit };
}

async function resolveChart(framework, chartType, variant, ctx) {
  const args = { framework, chart_type: chartType, mode: 'full' };
  if (variant) args.variant = variant;
  const data = await callUpstream(ctx, 'carbon_get_charts', args);
  const notFound = typeof data?.error === 'string' || data?.result?.error === 'not_found';
  if (notFound || data?.variant_not_found === true) {
    throw fail('OBJECT_NOT_FOUND', oneLine(data?.error || data?.variant_note) || '指定的图表示例或变体不存在');
  }
  return { type: 'carbon', data };
}

function decodeQuery(raw) {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

async function resolveDocument(rawQuery, ctx) {
  const query = oneLine(decodeQuery(rawQuery));
  if (!query) throw fail('OBJECT_INVALID_REF', '文档查询不能为空');
  const data = await callUpstream(ctx, 'carbon_docs_search', { query, size: 10 });
  const results = extractResults(data);
  if (!results.length) throw fail('OBJECT_NOT_FOUND', `未找到与“${query}”相关的文档`);
  return { type: 'document', data: { query, results } };
}

export async function resolve(address, _context, ctx) {
  const component = /^carbon=(react|web-components)\/([a-z0-9]+(?:-[a-z0-9]+)*)$/.exec(address);
  if (component) return resolveComponent(component[1], component[2], ctx);
  const chart = CHART_PATTERN.exec(address);
  if (chart) return resolveChart(chart[1], chart[2], chart[3], ctx);
  const documentMatch = /^document=(.+)$/.exec(address);
  if (documentMatch) return resolveDocument(documentMatch[1], ctx);
  throw fail('OBJECT_INVALID_REF', '未知地址');
}

function normalizeLimit(value) {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed < 1) return 8;
  return Math.min(parsed, 20);
}

function searchCandidates(hits, limit) {
  const candidates = [];
  for (const hit of hits) {
    if (candidates.length >= limit) break;
    const ref = componentRef(hit);
    if (ref) candidates.push({ ref, text: describeComponent(hit) });
  }
  return candidates;
}

export const engine = {
  id: 'gateway.search:carbon-93145a0b',
  group: 'gateway.search',
  name: 'carbon-93145a0b',
  displayName: 'Carbon 设计系统',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['button', 'modal accessibility', 'data table']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        if (options?.signal?.aborted) throw fail('UPSTREAM_ERROR', '搜索已取消');
        const text = oneLine(query);
        if (!text) return { ok: false, latencyMs: 0, error: { kind: 'api', message: '查询不能为空' } };
        const limit = normalizeLimit(options?.recallLimit);
        const data = await callUpstream(ctx, 'carbon_code_search', { query: text, size: limit });
        const results = searchCandidates(extractResults(data), limit);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: oneLine(error?.message) || '搜索失败' }
        };
      }
    }
  }
};
