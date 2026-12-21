const ADAPTER = 'company-jobs-8-ats-incl-workday-e0753778';
const TOOL = 'splee73--company-jobs-api';
const MAX_JOBS = 500;

function fail(message, code = 'OBJECT_UPSTREAM_ERROR') {
  return Object.assign(new Error(message), { code });
}

function invalidRef() {
  return fail('地址必须为 company=<公司域、招聘页地址、ATS slug> 或编码后的 Workday 配置', 'OBJECT_INVALID_REF');
}

function upstreamError(message) {
  const authProblem = /token|unauthori[sz]ed|forbidden|401|403/i.test(message);
  return fail(message || '上游工具返回错误', authProblem ? 'OBJECT_AUTH_REQUIRED' : 'OBJECT_UPSTREAM_ERROR');
}

function parseAdvanced(raw) {
  const params = new URLSearchParams(raw);
  const keys = [...new Set(params.keys())].sort().join(',');
  if (keys !== 'domain,provider,token' || params.get('provider') !== 'workday') {
    throw invalidRef();
  }
  const domain = params.get('domain');
  const token = params.get('token');
  if (!domain || !token) {
    throw invalidRef();
  }
  return { advanced: { domain, provider: 'workday', token } };
}

function parseAddress(address) {
  if (typeof address !== 'string' || !address) {
    throw invalidRef();
  }
  let raw;
  try {
    raw = decodeURIComponent(address);
  } catch {
    throw invalidRef();
  }
  if (!raw || raw.length > 1000 || /[\u0000-\u001f]/.test(raw)) {
    throw invalidRef();
  }
  const looksLikeWorkday = raw.startsWith('domain=') && raw.includes('&provider=') && raw.includes('&token=');
  return looksLikeWorkday ? parseAdvanced(raw) : { simple: raw };
}

function companyLabel(parsed) {
  return parsed.advanced ? parsed.advanced.domain : parsed.simple;
}

function makeRef(parsed) {
  const key = parsed.advanced
    ? new URLSearchParams(parsed.advanced).toString()
    : parsed.simple;
  return `${ADAPTER}@company=${encodeURIComponent(key)}`;
}

function buildArgs(parsed) {
  const args = {
    companies: [],
    companiesAdvanced: [],
    newOnly: false,
    maxJobsPerCompany: MAX_JOBS
  };
  if (parsed.advanced) {
    args.companiesAdvanced = [parsed.advanced];
  } else {
    args.companies = [parsed.simple];
  }
  return args;
}

function resultText(result) {
  return (result?.content ?? [])
    .filter((part) => part?.type === 'text')
    .map((part) => String(part.text ?? ''))
    .join('\n')
    .trim();
}

function resultPayload(result) {
  if (result?.isError) {
    throw upstreamError(resultText(result));
  }
  if (result?.structuredContent != null) {
    return result.structuredContent;
  }
  const text = resultText(result);
  if (!text) {
    throw fail('上游未返回内容');
  }
  try {
    return JSON.parse(text);
  } catch {
    throw fail('上游返回不是 JSON');
  }
}

function extractRows(payload) {
  const rows = Array.isArray(payload)
    ? payload
    : (Array.isArray(payload?.items) ? payload.items : null);
  if (!rows) {
    throw fail('上游返回不是职位数组');
  }
  const errorRows = rows.filter((row) => row && typeof row === 'object' && row.error);
  if (errorRows.length > 0 && rows.length === 1) {
    throw upstreamError(String(errorRows[0].error));
  }
  return rows.filter((row) => row && typeof row === 'object' && !row.error);
}

async function runJobs(parsed, ctx) {
  const result = await ctx.mcp.call(TOOL, buildArgs(parsed));
  return extractRows(resultPayload(result));
}

function summarize(rows, parsed) {
  if (!rows.length) {
    return [];
  }
  const titles = rows
    .slice(0, 5)
    .map((row) => String(row.title || row.name || '未命名职位'))
    .join('、');
  const text = `${companyLabel(parsed)}：返回 ${rows.length} 个开放职位${titles ? `；示例：${titles}` : ''}`
    .replace(/[\r\n]+/g, ' ')
    .slice(0, 800);
  return [{ ref: makeRef(parsed), text }];
}

export async function resolve(address, options, ctx) {
  const parsed = parseAddress(address);
  const jobs = await runJobs(parsed, ctx);
  if (!jobs.length) {
    throw fail('该公司当前没有返回职位', 'OBJECT_NOT_FOUND');
  }
  return {
    type: 'company',
    data: {
      company: companyLabel(parsed),
      source: parsed.advanced ? 'workday' : 'auto',
      jobCount: jobs.length,
      jobs
    }
  };
}

export const engine = {
  id: 'gateway.search:company-jobs-8-ats-incl-workday-e0753778',
  group: 'gateway.search',
  name: 'company-jobs-8-ats-incl-workday-e0753778',
  displayName: '公司招聘职位（8 种 ATS）',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: ['stripe.com', 'figma.com']
  }],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const q = String(query ?? '').trim();
        if (!q) {
          throw fail('查询不能为空');
        }
        const parsed = parseAddress(q);
        const rows = await runJobs(parsed, ctx);
        return {
          ok: true,
          latencyMs: Date.now() - started,
          results: summarize(rows, parsed)
        };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: {
            kind: 'api',
            message: error?.message || '读取上游失败'
          }
        };
      }
    }
  }
};
