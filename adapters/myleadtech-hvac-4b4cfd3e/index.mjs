const ADAPTER_ID = 'myleadtech-hvac-4b4cfd3e';
const ANSWER_KEYS = new Set(['brand', 'model_reference', 'fault_code', 'language', 'audience', 'limit']);
const MODEL_KEYS = new Set(['brand', 'market', 'language']);
const ANSWER_DEFAULTS = ['brand', 'model_reference', 'fault_code', 'language', 'audience'];
const AUDIENCES = new Set(['technician', 'homeowner']);
const AUTH_MESSAGE = '上游要求有效的 MyLeadTech API 凭据';
const AUTH_PATTERN = /unauthori[sz]ed|forbidden|authentication|invalid[ _-]?(?:api[ _-]?)?key|api[ _-]?key|bearer|(?:^|\D)(?:401|403)(?:\D|$)/i;

function invalidRef(message = '地址格式无效') {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function authRequired() {
  return Object.assign(new Error(AUTH_MESSAGE), { code: 'OBJECT_AUTH_REQUIRED' });
}

function isAuthError(text) {
  return AUTH_PATTERN.test(text);
}

function decodePart(raw) {
  try {
    return decodeURIComponent(raw);
  } catch {
    throw invalidRef('地址包含无效的百分号编码');
  }
}

function validParam(key, value, params, allowed) {
  return allowed.has(key) && Boolean(value) && !Object.hasOwn(params, key);
}

function parseParams(raw, allowed) {
  if (raw === null) return {};
  if (!raw) throw invalidRef('地址查询参数为空');
  const params = {};
  for (const [key, value] of new URLSearchParams(raw)) {
    if (!validParam(key, value, params, allowed)) throw invalidRef('地址查询参数重复、为空或不受支持');
    params[key] = value;
  }
  return params;
}

function parseAddress(address, kind, allowed) {
  if (typeof address !== 'string') throw invalidRef();
  const prefix = `${kind}=`;
  if (!address.startsWith(prefix)) throw invalidRef();
  const rest = address.slice(prefix.length);
  const pos = rest.indexOf('?');
  const value = decodePart(pos < 0 ? rest : rest.slice(0, pos));
  if (!value) throw invalidRef('地址缺少业务对象标识');
  const rawQuery = pos < 0 ? null : rest.slice(pos + 1);
  return { value, params: parseParams(rawQuery, allowed) };
}

function parseLimit(raw) {
  if (!/^[1-9]\d*$/.test(raw)) throw invalidRef('limit 必须是正整数');
  const value = Number(raw);
  if (!Number.isSafeInteger(value)) throw invalidRef('limit 超出范围');
  return value;
}

function buildAnswerArgs(question, params) {
  const args = { question };
  for (const key of ANSWER_DEFAULTS) {
    if (params[key] !== undefined) args[key] = params[key];
  }
  if (params.limit !== undefined) args.limit = parseLimit(params.limit);
  if (args.audience !== undefined && !AUDIENCES.has(args.audience)) throw invalidRef('audience 只能是 technician 或 homeowner');
  return args;
}

function buildModelArgs(reference, params) {
  const args = { reference };
  for (const key of ['brand', 'market', 'language']) {
    if (params[key] !== undefined) args[key] = params[key];
  }
  return args;
}

function contentText(result) {
  if (!result || !Array.isArray(result.content)) return '';
  return result.content
    .filter((item) => item && typeof item.text === 'string')
    .map((item) => item.text)
    .join('\n');
}

function assertObject(data) {
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    throw new Error('上游返回格式无效：预期为对象');
  }
  if (Object.keys(data).length === 0) throw new Error('上游返回空对象');
  return data;
}

function parsePayload(result) {
  if (result && result.structuredContent != null) {
    return assertObject(result.structuredContent);
  }
  const text = contentText(result);
  if (!text) throw new Error('上游未返回可解析内容');
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('上游文本内容不是有效 JSON');
  }
  return assertObject(data);
}

function upstreamFailure(result) {
  const detail = contentText(result);
  if (isAuthError(detail)) return authRequired();
  const suffix = detail ? `：${detail.slice(0, 300)}` : '';
  return new Error(`上游工具调用失败${suffix}`);
}

function normalizeThrown(error) {
  const detail = error instanceof Error ? error.message : String(error);
  if (isAuthError(detail)) return authRequired();
  return error instanceof Error ? error : new Error(detail);
}

async function callTool(ctx, name, args) {
  let result;
  try {
    result = await ctx.mcp.call(name, args);
  } catch (error) {
    throw normalizeThrown(error);
  }
  if (!result) throw new Error('上游工具没有返回结果');
  if (result.isError) throw upstreamFailure(result);
  return parsePayload(result);
}

function requireQuery(query) {
  if (typeof query !== 'string' || !query.trim()) {
    throw Object.assign(new Error('查询不能为空'), { kind: 'input' });
  }
  return query.trim();
}

function requireSummary(data) {
  if (typeof data.summary !== 'string' || !data.summary.trim()) {
    throw new Error('上游回答缺少 summary，无法作为单行搜索结果返回');
  }
  return data.summary.trim().replace(/\s+/g, ' ');
}

export async function resolve(address, _options, ctx) {
  if (typeof address === 'string' && address.startsWith('answer=')) {
    const { value, params } = parseAddress(address, 'answer', ANSWER_KEYS);
    const data = await callTool(ctx, 'answer_hvac_question', buildAnswerArgs(value, params));
    return { type: 'answer', data };
  }
  if (typeof address === 'string' && address.startsWith('model=')) {
    const { value, params } = parseAddress(address, 'model', MODEL_KEYS);
    const data = await callTool(ctx, 'resolve_equipment', buildModelArgs(value, params));
    return { type: 'model', data };
  }
  throw invalidRef('未知地址类型，仅支持 answer= 或 model=');
}

export const engine = {
  id: 'gateway.search:myleadtech-hvac-4b4cfd3e',
  group: 'gateway.search',
  name: 'myleadtech_hvac',
  displayName: 'MyLeadTech HVAC 问答',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: [
        'How often should an HVAC air filter be replaced?',
        'What does fault code E4 mean on a Carrier unit?'
      ]
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, _options, ctx) {
      const started = Date.now();
      try {
        const question = requireQuery(query);
        const data = await callTool(ctx, 'answer_hvac_question', { question });
        const text = requireSummary(data);
        const ref = `${ADAPTER_ID}@answer=${encodeURIComponent(question)}`;
        return { ok: true, latencyMs: Date.now() - started, results: [{ ref, text }] };
      } catch (error) {
        const kind = error && error.kind === 'input' ? 'input' : 'api';
        const message = error instanceof Error ? error.message : String(error);
        return { ok: false, latencyMs: Date.now() - started, error: { kind, message } };
      }
    }
  }
};
