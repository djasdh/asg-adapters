const ADAPTER_ID = 'common-paper-a3d2715f';
const GET_TOOL = 'get_agreement';
const SEARCH_TOOL = 'search_agreements';
const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;

function adapterError(message, code) {
  return Object.assign(new Error(message), code ? { code } : {});
}

function resultText(result) {
  const parts = Array.isArray(result?.content) ? result.content : [];
  return parts
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
}

function upstreamError(result) {
  const message = resultText(result) || 'Common Paper 上游调用失败';
  const lower = message.toLowerCase();
  if (/unauth|oauth|authentication|login|sign[ -]?in|401|403|forbidden|credential|token/.test(lower)) {
    return adapterError(message, 'OBJECT_AUTH_REQUIRED');
  }
  if (/not found|404|no such|does not exist/.test(lower)) {
    return adapterError(message, 'OBJECT_NOT_FOUND');
  }
  return adapterError(message, 'OBJECT_UPSTREAM_ERROR');
}

function readPayload(result) {
  if (result?.isError) throw upstreamError(result);
  if (result?.structuredContent && typeof result.structuredContent === 'object') {
    return result.structuredContent;
  }
  const text = resultText(result);
  if (!text) throw adapterError('Common Paper 未返回可解析内容', 'OBJECT_UPSTREAM_ERROR');
  try {
    return JSON.parse(text);
  } catch {
    throw adapterError('Common Paper 返回了非 JSON 内容', 'OBJECT_UPSTREAM_ERROR');
  }
}

function stringField(object, names) {
  for (const name of names) {
    const value = object?.[name];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

function contractId(value) {
  return stringField(value, ['id', 'agreementId', 'agreement_id', 'uuid']);
}

function contractRecord(payload) {
  let value = payload;
  for (let depth = 0; depth < 3; depth += 1) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) break;
    const nested = value.agreement ?? value.contract ?? value.data;
    if (!nested || typeof nested !== 'object' || Array.isArray(nested)) break;
    value = nested;
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw adapterError('Common Paper 返回的协议格式无效', 'OBJECT_UPSTREAM_ERROR');
  }
  return value;
}

export async function resolve(address, options, ctx) {
  const match = /^contract=([^=]+)$/.exec(address);
  const id = match?.[1] ?? '';
  if (!ID_PATTERN.test(id)) throw adapterError('无效的合同地址', 'OBJECT_INVALID_REF');

  const callOptions = options?.signal ? { signal: options.signal } : undefined;
  const result = await ctx.mcp.call(GET_TOOL, { agreementId: id }, callOptions);
  const contract = contractRecord(readPayload(result));
  const actualId = contractId(contract);
  if (!actualId) throw adapterError('上游协议缺少 ID', 'OBJECT_UPSTREAM_ERROR');
  if (actualId !== id) throw adapterError('上游返回的协议 ID 与请求不一致', 'OBJECT_UPSTREAM_ERROR');

  return { type: 'contract', data: contract };
}

function searchRows(payload) {
  const candidates = [
    payload,
    payload?.data,
    payload?.agreements,
    payload?.agreements?.items,
    payload?.data?.agreements,
    payload?.data?.agreements?.items,
    payload?.results,
    payload?.data?.results,
    payload?.items,
    payload?.data?.items
  ];
  for (const candidate of candidates) {
    if (Array.isArray(candidate)) return candidate;
  }
  return [];
}

function searchResult(row) {
  if (!row || typeof row !== 'object' || Array.isArray(row)) return null;
  const nested = row.agreement ?? row.contract;
  const record = nested && typeof nested === 'object' && !Array.isArray(nested) ? nested : row;
  const id = contractId(record) || contractId(row);
  if (!ID_PATTERN.test(id)) return null;

  const title = stringField(record, ['name', 'title', 'agreementName', 'agreement_name']) || `合同 ${id}`;
  let counterparty = stringField(record, ['counterpartyName', 'counterparty_name', 'counterparty']);
  if (!counterparty && record.counterparty && typeof record.counterparty === 'object') {
    counterparty = stringField(record.counterparty, ['name', 'companyName', 'company_name']);
  }
  const status = stringField(record, ['status', 'state']);
  const type = stringField(record, ['agreementType', 'agreement_type', 'type']);
  const text = [title, counterparty, status, type]
    .filter(Boolean)
    .join(' · ')
    .replace(/\s+/g, ' ')
    .trim();

  return { ref: `${ADAPTER_ID}@contract=${id}`, text };
}

function recallLimit(options) {
  const value = Number(options?.recallLimit);
  if (!Number.isFinite(value) || value <= 0) return 10;
  return Math.min(Math.floor(value), 50);
}

export const engine = {
  id: `gateway.search:${ADAPTER_ID}`,
  group: 'gateway.search',
  name: 'common-paper',
  displayName: 'Common Paper 协议',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['与 Acme 的有效保密协议', '未来 90 天内到期的合同']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      const text = typeof query === 'string' ? query.trim() : '';
      if (!text) {
        return { ok: false, latencyMs: Date.now() - started, error: { kind: 'api', message: '查询不能为空' } };
      }
      try {
        const limit = recallLimit(options);
        const callOptions = options?.signal ? { signal: options.signal } : undefined;
        const result = await ctx.mcp.call(SEARCH_TOOL, { query: text, limit }, callOptions);
        const payload = readPayload(result);
        const results = searchRows(payload)
          .map(searchResult)
          .filter(Boolean)
          .slice(0, limit);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        const message = error?.code === 'OBJECT_AUTH_REQUIRED'
          ? '需要完成 Common Paper OAuth 登录后才能搜索'
          : (error?.message || '搜索失败');
        return { ok: false, latencyMs: Date.now() - started, error: { kind: 'api', message } };
      }
    }
  }
};
