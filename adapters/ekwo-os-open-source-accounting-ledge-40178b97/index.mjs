const ADAPTER = 'ekwo-os-open-source-accounting-ledge-40178b97';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const AUTH_ERROR = /auth|unauthor|forbidden|permission|credential|password|token|jwt|apikey|api key|anon|service_role|login|sign in|row[- ]level|missing_configuration|missing_credentials/i;
const NOT_FOUND_ERROR = /unknown_company|unknown company|not[_ ]found|does not exist|no rows|no company/i;
const COMPANY_TEXT_FIELDS = [
  'id',
  'name',
  'country',
  'fiscal_country',
  'tax_number',
  'currency_code',
  'your_role',
];

function coded(code, message) {
  return Object.assign(new Error(message), { code });
}

function messageOf(error) {
  return error instanceof Error ? error.message : String(error);
}

function classifyReadError(error) {
  if (error && typeof error.code === 'string' && error.code.startsWith('OBJECT_')) return error;
  const message = messageOf(error);
  if (AUTH_ERROR.test(message)) return coded('OBJECT_AUTH_REQUIRED', message);
  if (NOT_FOUND_ERROR.test(message)) return coded('OBJECT_NOT_FOUND', message);
  return error instanceof Error ? error : new Error(message);
}

function contentText(result) {
  if (!result || !Array.isArray(result.content)) return '';
  return result.content
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
}

function parsePayload(result) {
  if (!result || typeof result !== 'object') throw new Error('上游返回了空响应');
  if (result.isError) throw new Error(contentText(result) || '上游工具返回错误');
  if (result.structuredContent && typeof result.structuredContent === 'object') {
    return result.structuredContent;
  }
  const text = contentText(result);
  if (!text) throw new Error('上游响应没有可解析的内容');
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('上游响应不是 JSON 对象或数组');
  }
}

async function callUpstream(ctx, tool, args) {
  try {
    return parsePayload(await ctx.mcp.call(tool, args));
  } catch (error) {
    throw classifyReadError(error);
  }
}

function bookIdFrom(address) {
  const match = /^book=(.+)$/.exec(address);
  if (!match || !UUID.test(match[1])) {
    throw coded('OBJECT_INVALID_REF', 'book 地址必须使用公司 UUID：book=<company_uuid>');
  }
  return match[1].toLowerCase();
}

function parseUserAddress(address) {
  if (!/^user=(self|me|current)$/.test(address)) {
    throw coded('OBJECT_INVALID_REF', 'user 地址仅支持 user=self、user=me 或 user=current');
  }
}

export async function resolve(address, _options, ctx) {
  if (address.startsWith('book=')) {
    const id = bookIdFrom(address);
    const data = await callUpstream(ctx, 'get_company', { company_id: id });
    return { type: 'book', data };
  }
  if (address.startsWith('user=')) {
    parseUserAddress(address);
    const data = await callUpstream(ctx, 'status', {});
    return { type: 'user', data };
  }
  throw coded('OBJECT_INVALID_REF', '未知地址；支持 book=<company_uuid> 与 user=self');
}

function companyRows(payload) {
  if (!payload || !Array.isArray(payload.companies)) {
    throw new Error('list_companies 响应缺少 companies 数组');
  }
  return payload.companies.filter((row) => row && typeof row.id === 'string' && UUID.test(row.id));
}

function companyText(row) {
  return COMPANY_TEXT_FIELDS
    .map((key) => row[key])
    .filter((value) => typeof value === 'string')
    .join(' ')
    .toLowerCase();
}

function matchesTokens(row, tokens) {
  const text = companyText(row);
  return tokens.every((token) => text.includes(token));
}

function companySummary(row) {
  const parts = [
    typeof row.name === 'string' ? row.name : row.id,
    typeof row.country === 'string' ? row.country : '',
    typeof row.currency_code === 'string' ? row.currency_code : '',
    typeof row.your_role === 'string' ? row.your_role : '',
    row.id,
  ].filter(Boolean);
  return parts.join(' | ').replace(/[\r\n]+/g, ' ');
}

function recallLimitOf(options) {
  const requested = Number(options && options.recallLimit);
  if (!Number.isFinite(requested) || requested <= 0) return 20;
  return Math.min(200, Math.max(1, Math.trunc(requested)));
}

export const engine = {
  id: 'gateway.search:ekwo-books',
  group: 'gateway.search',
  name: 'ekwo-books',
  displayName: 'Ekwo OS 账簿',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['Acme', 'Belgium EUR', 'accountant'],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const tokens = String(query || '')
          .trim()
          .toLowerCase()
          .split(/\s+/)
          .filter(Boolean);
        if (tokens.length === 0) {
          return { ok: true, latencyMs: Date.now() - started, results: [] };
        }
        const payload = await callUpstream(ctx, 'list_companies', {});
        const rows = companyRows(payload).filter((row) => matchesTokens(row, tokens));
        const results = rows.slice(0, recallLimitOf(options)).map((row) => ({
          ref: `${ADAPTER}@book=${row.id.toLowerCase()}`,
          text: companySummary(row),
        }));
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: messageOf(error) },
        };
      }
    },
  },
};
