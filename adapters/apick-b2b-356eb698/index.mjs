const ADAPTER = 'apick-b2b-356eb698';
const SOURCE = 'apick_b2b_356eb698_biz_package_lead';
const AUTH_RE = /unauthori[sz]ed|forbidden|\b401\b|\b403\b|api[\s_-]*key|license|인증|허가|토큰/i;
const BIZ_NO_RE = /^\d{10}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+$/;

function contentText(result) {
  if (!Array.isArray(result?.content)) return '';
  return result.content
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n');
}

function upstreamError(result) {
  const detail = (contentText(result) || JSON.stringify(result ?? {}))
    .replace(/\s+/g, ' ')
    .slice(0, 300);
  const error = new Error(`APICK 调用失败: ${detail || '未知错误'}`);
  if (AUTH_RE.test(detail)) error.code = 'OBJECT_AUTH_REQUIRED';
  return error;
}

function parsePayload(result) {
  let data = result?.structuredContent;
  if (data == null) {
    const text = contentText(result);
    if (!text) throw new Error('APICK 返回为空');
    try {
      data = JSON.parse(text);
    } catch {
      throw new Error('APICK 返回不是 JSON');
    }
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('APICK 返回格式异常');
  }
  return data;
}

async function callSource(args, ctx) {
  let result;
  try {
    result = await ctx.mcp.call(SOURCE, args);
  } catch (error) {
    const message = String(error?.message ?? error);
    if (AUTH_RE.test(message)) {
      throw Object.assign(new Error(`APICK 认证失败: ${message}`), { code: 'OBJECT_AUTH_REQUIRED' });
    }
    throw error instanceof Error ? error : new Error(message);
  }
  if (result?.isError) throw upstreamError(result);
  return parsePayload(result);
}

function itemsOf(data) {
  if (!Array.isArray(data.items)) throw new Error('APICK 返回缺少 items 数组');
  return data.items.filter((item) => item && typeof item === 'object' && !Array.isArray(item));
}

function normalizeBizNo(value) {
  return String(value ?? '').replace(/\D/g, '');
}

function invalidRef(message = '地址格式无效') {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function notFound(message = '未找到对应企业线索') {
  return Object.assign(new Error(message), { code: 'OBJECT_NOT_FOUND' });
}

function decodePart(raw) {
  try {
    return decodeURIComponent(raw);
  } catch {
    throw invalidRef('地址编码无效');
  }
}

async function resolvePackage(raw, ctx) {
  const bizNo = normalizeBizNo(raw);
  if (!BIZ_NO_RE.test(bizNo)) throw invalidRef('营业执照号应为10位数字');
  const data = await callSource({ biz_no: bizNo, page: 1, per_page: 20 }, ctx);
  const item = itemsOf(data).find((entry) => normalizeBizNo(entry.biz_no) === bizNo);
  if (!item) throw notFound();
  return { type: 'package', data: item };
}

async function resolveEmail(raw, ctx) {
  const email = decodePart(raw).trim().toLowerCase();
  if (email.length > 254 || !EMAIL_RE.test(email)) throw invalidRef('邮箱地址无效');
  const data = await callSource({ email, page: 1, per_page: 20 }, ctx);
  const item = itemsOf(data)[0];
  if (!item) throw notFound('未找到使用该邮箱的企业线索');
  const result = { type: 'email', data: item };
  const bizNo = normalizeBizNo(item.biz_no);
  if (BIZ_NO_RE.test(bizNo)) {
    result.links = {
      package: { ref: `${ADAPTER}@package=${bizNo}`, text: '对应企业线索' }
    };
  }
  return result;
}

export async function resolve(address, _options, ctx) {
  const match = /^(package|email)=(.+)$/.exec(String(address ?? ''));
  if (!match) throw invalidRef();
  return match[1] === 'package'
    ? resolvePackage(match[2], ctx)
    : resolveEmail(match[2], ctx);
}

function clampLimit(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.min(Math.floor(number), 50) : 10;
}

function toSearchResult(item) {
  const bizNo = normalizeBizNo(item.biz_no);
  if (!BIZ_NO_RE.test(bizNo)) return null;
  const text = JSON.stringify(item).replace(/\s+/g, ' ').slice(0, 800);
  return { ref: `${ADAPTER}@package=${bizNo}`, text };
}

export const engine = {
  id: 'gateway.search:apick-b2b-356eb698',
  group: 'gateway.search',
  name: 'apick-b2b-356eb698',
  displayName: 'APICK B2B 销售线索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['삼성전자', '서울 소프트웨어']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const keyword = String(query ?? '').trim();
        if (!keyword) throw new Error('搜索词不能为空');
        const limit = clampLimit(options?.recallLimit);
        const data = await callSource({ biz_nm: keyword, page: 1, per_page: limit }, ctx);
        const results = itemsOf(data).map(toSearchResult).filter(Boolean).slice(0, limit);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: String(error?.message ?? error) }
        };
      }
    }
  }
};
