const ADAPTER = 'vein-f232ee61';
const SEARCH_SOURCE = 'vein_company_search';
const DETAIL_SOURCE = 'vein_company_detail';

function fail(message, code) {
  return Object.assign(new Error(message), { code });
}

function resultText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  const item = content.find((entry) => entry?.type === 'text');
  return typeof item?.text === 'string' ? item.text : '';
}

function upstreamError(label, result) {
  const message = resultText(result);
  if (/401|403|unauthori[sz]ed|forbidden|api[ _-]?key|token|鉴权|认证|凭据/i.test(message)) {
    return fail(`${label}失败：VEIN 凭据无效或缺失`, 'OBJECT_AUTH_REQUIRED');
  }
  return fail(`${label}失败：上游返回错误`, 'OBJECT_UPSTREAM_ERROR');
}

function payload(result, label) {
  if (result?.isError) throw upstreamError(label, result);
  if (result?.structuredContent && typeof result.structuredContent === 'object') {
    return result.structuredContent;
  }
  const text = resultText(result);
  if (!text) throw fail(`${label}失败：上游未返回数据`, 'OBJECT_UPSTREAM_ERROR');
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === 'object') return parsed;
  } catch {
    // 下方统一抛错
  }
  throw fail(`${label}失败：上游响应不是 JSON 对象`, 'OBJECT_UPSTREAM_ERROR');
}

async function call(source, args, ctx, label) {
  const result = await ctx.mcp.call(source, args);
  return payload(result, label);
}

function listFrom(data) {
  if (Array.isArray(data)) return data;
  for (const key of ['items', 'companies', 'results', 'data']) {
    const value = data?.[key];
    if (Array.isArray(value)) return value;
  }
  return [];
}

function nameOf(company) {
  const value = company?.name ?? company?.company_name ?? company?.companyName ?? company?.title;
  return typeof value === 'string' && value.trim() ? value.trim() : '';
}

function refOf(company) {
  const name = nameOf(company);
  return name ? `${ADAPTER}@company=${encodeURIComponent(name)}` : '';
}

function lineOf(company) {
  const parts = [
    nameOf(company),
    company?.code ?? company?.stock_code ?? company?.ticker,
    company?.industry,
    company?.summary ?? company?.description,
  ].filter((value) => value !== undefined && value !== null && String(value).trim() !== '');
  return parts.join(' · ').replace(/\s+/g, ' ').slice(0, 600);
}

function parseRef(address) {
  const match = /^company=(.+)$/.exec(address);
  if (!match) throw fail('未知地址', 'OBJECT_INVALID_REF');
  let name;
  try {
    name = decodeURIComponent(match[1]).trim();
  } catch {
    throw fail('公司名称编码无效', 'OBJECT_INVALID_REF');
  }
  if (!name) throw fail('公司名称不能为空', 'OBJECT_INVALID_REF');
  return name;
}

function unwrapCompany(data) {
  if (data?.found === false) return null;
  const company = data?.company ?? data?.data ?? data;
  if (!company || typeof company !== 'object' || Array.isArray(company)) return null;
  return company;
}

export async function resolve(address, { signal, version }, ctx) {
  const name = parseRef(address);
  const data = await call(DETAIL_SOURCE, { name }, ctx, '公司读取');
  const company = unwrapCompany(data);
  if (!company) throw fail('未找到该公司', 'OBJECT_NOT_FOUND');
  return { type: 'company', data: company };
}

export const engine = {
  id: 'gateway.search:vein-f232ee61',
  group: 'gateway.search',
  name: 'vein-f232ee61',
  displayName: '矿脉 VEIN · 公司检索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['宁德时代 动力电池', '比亚迪 新能源汽车'],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const data = await call(SEARCH_SOURCE, { query }, ctx, '公司检索');
        const limit =
          Number.isInteger(options?.recallLimit) && options.recallLimit > 0 ? options.recallLimit : 10;
        const results = listFrom(data)
          .map((company) => ({ ref: refOf(company), text: lineOf(company) }))
          .filter((row) => row.ref && row.text)
          .slice(0, limit);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: error?.message || '上游公司检索失败' },
        };
      }
    },
  },
};
