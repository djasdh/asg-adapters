const ADAPTER_ID = 'fermat-360-d41af59f';
const ASK_SOURCE = 'fermat360_vraag_fermat';
const FETCH_SOURCE = 'fermat360_haal_antwoord';
const REF_PREFIX = `${ADAPTER_ID}@answer=`;
const ID_PATTERN = /^[A-Za-z0-9._~%-]+$/;
const PENDING_STATES = new Set(['in_behandeling', 'pending', 'processing', 'bezig', 'queued', 'wacht']);
const FAILED_STATES = new Set(['mislukt', 'failed', 'error', 'fout', 'geannuleerd', 'cancelled', 'canceled']);

function makeError(message, code) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function compact(value, limit) {
  return String(value).replace(/\s+/g, ' ').trim().slice(0, limit);
}

function invalidRef() {
  return makeError(`无效的 answer 地址；应使用 ${REF_PREFIX}<gesprek_id>`, 'OBJECT_INVALID_REF');
}

function parseAnswerRef(address) {
  if (typeof address !== 'string' || !address.startsWith(REF_PREFIX)) throw invalidRef();
  const encoded = address.slice(REF_PREFIX.length);
  if (!encoded || encoded.length > 1024 || !ID_PATTERN.test(encoded)) throw invalidRef();
  let id;
  try {
    id = decodeURIComponent(encoded);
  } catch {
    throw invalidRef();
  }
  if (!id || /[\s@]/.test(id)) throw invalidRef();
  return id;
}

function encodeId(id) {
  return encodeURIComponent(id).replace(/[!'()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
}

function makeRef(id) {
  return `${REF_PREFIX}${encodeId(id)}`;
}

function extractText(result) {
  const parts = Array.isArray(result?.content) ? result.content : [];
  return parts
    .map((part) => (part && typeof part.text === 'string' ? part.text : ''))
    .filter(Boolean)
    .join('\n')
    .trim();
}

function classifyUpstreamError(result) {
  const message = compact(extractText(result) || '上游工具返回错误', 300);
  if (/(401|unauthori[sz]ed|authentication|oauth|invalid[_\s-]?token|expired[_\s-]?token|login required|toegang geweigerd|niet ingelogd|aanmelden)/i.test(message)) {
    return makeError(`Fermat 360 需要有效的 OAuth 授权：${message}`, 'OBJECT_AUTH_REQUIRED');
  }
  if (/(404|not found|niet gevonden|onbekend gesprek|unknown conversation)/i.test(message)) {
    return makeError(`Fermat 360 未找到对应答案：${message}`, 'OBJECT_NOT_FOUND');
  }
  return makeError(`Fermat 360 读取失败：${message}`, 'OBJECT_UNAVAILABLE');
}

function tryParseObject(text) {
  try {
    const value = JSON.parse(text);
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

function payloadOf(result) {
  if (result?.isError) throw classifyUpstreamError(result);
  const structured = result?.structuredContent;
  if (structured && typeof structured === 'object' && !Array.isArray(structured)) return structured;
  const text = extractText(result);
  if (!text) throw makeError('Fermat 360 返回空内容', 'OBJECT_UNAVAILABLE');
  return tryParseObject(text) || { antwoord: text };
}

function answerText(payload) {
  for (const key of ['antwoord', 'answer', 'tekst', 'text']) {
    const value = payload?.[key];
    if (typeof value === 'string' && value.trim()) return value;
  }
  return '';
}

function statusOf(payload) {
  const value = payload?.status ?? payload?.state;
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

function failureDetail(payload) {
  const detail = payload?.fout ?? payload?.error ?? payload?.melding;
  if (!detail) return '';
  if (typeof detail === 'string') return `：${compact(detail, 240)}`;
  try {
    return `：${compact(JSON.stringify(detail), 240)}`;
  } catch {
    return '';
  }
}

function readConversationId(payload) {
  const value = payload?.gesprek_id;
  if (typeof value === 'string' && value.trim()) return value.trim();
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return '';
}

function validateSettled(payload, id) {
  const state = statusOf(payload);
  if (FAILED_STATES.has(state)) {
    throw makeError(`Fermat 360 未能生成答案${failureDetail(payload)}`, 'OBJECT_UNAVAILABLE');
  }
  if (PENDING_STATES.has(state) || !answerText(payload)) {
    if (PENDING_STATES.has(state) || !state) {
      throw makeError('答案仍在生成中，请稍后重试', 'OBJECT_PENDING');
    }
    throw makeError(`答案暂不可用（状态：${state}）`, 'OBJECT_UNAVAILABLE');
  }
  if (payload.gesprek_id == null) payload.gesprek_id = id;
  return payload;
}

function callUpstream(ctx, source, args, signal) {
  return ctx.mcp.call(source, args, { signal });
}

async function fetchAnswer(ctx, id, signal) {
  const result = await callUpstream(ctx, FETCH_SOURCE, { gesprek_id: id }, signal);
  return validateSettled(payloadOf(result), id);
}

async function askAndSettle(question, signal, ctx) {
  const result = await callUpstream(ctx, ASK_SOURCE, { vraag: question }, signal);
  const asked = payloadOf(result);
  const id = readConversationId(asked);
  if (!id) {
    throw makeError('vraag_fermat 响应缺少 gesprek_id，无法生成可回取引用', 'OBJECT_UNAVAILABLE');
  }
  const state = statusOf(asked);
  const shouldFetch = PENDING_STATES.has(state) || (!answerText(asked) && !FAILED_STATES.has(state));
  if (shouldFetch) return { id, payload: await fetchAnswer(ctx, id, signal) };
  return { id, payload: validateSettled(asked, id) };
}

function firstString(...values) {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

function buildResultText(question, payload) {
  const title = firstString(payload?.titel, payload?.title) || question;
  const sources = payload?.citaties ?? payload?.citations ?? payload?.bronnen;
  const suffix = Array.isArray(sources) && sources.length ? ` Bronnen: ${sources.length}.` : '';
  return compact(`${title} — ${answerText(payload)}${suffix}`, 1800);
}

function normalizeQuestion(query) {
  return typeof query === 'string' ? compact(query, 4000) : '';
}

function searchError(started, message) {
  return {
    ok: false,
    latencyMs: Date.now() - started,
    error: { kind: 'api', message: compact(message || '查询失败', 500) || '查询失败' }
  };
}

export async function resolve(address, options, ctx) {
  const id = parseAnswerRef(address);
  const result = await callUpstream(ctx, FETCH_SOURCE, { gesprek_id: id }, options?.signal);
  return { type: 'answer', data: validateSettled(payloadOf(result), id) };
}

export const engine = {
  id: `gateway.search:${ADAPTER_ID}`,
  group: 'gateway.search',
  name: 'fermat360',
  displayName: 'Fermat 360 法律问答',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['Wat zegt de Hoge Raad over overmacht bij langdurige coronamaatregelen?']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const question = normalizeQuestion(query);
        if (!question) throw makeError('查询问题不能为空', 'OBJECT_INVALID_QUERY');
        const { id, payload } = await askAndSettle(question, options?.signal, ctx);
        return {
          ok: true,
          latencyMs: Date.now() - started,
          results: [{ ref: makeRef(id), text: buildResultText(question, payload) }]
        };
      } catch (error) {
        return searchError(started, error?.message || '查询失败');
      }
    }
  }
};
