const ADAPTER_ID = 'sluicebox-youtube-threads-and-reddit-696b1cda';
const REF_PREFIX = `${ADAPTER_ID}@actor=`;
const SOURCE_SEARCH = 'apify_actor_search';
const SOURCE_DETAILS = 'apify_actor_details';
const ACTOR_ADDRESS_RE = /^actor=(.+)$/;

function isRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function oneLine(value, max = 400) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function textValue(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function contentText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  const parts = [];
  for (const part of content) {
    if (part && typeof part.text === 'string' && part.text.trim()) {
      parts.push(part.text.trim());
    }
  }
  return parts.join('\n');
}

function upstreamError(result) {
  return oneLine(contentText(result), 400) || '上游工具返回错误';
}

function errorWithCode(message, code) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function mapUpstreamError(message) {
  const lower = message.toLowerCase();
  if (/unauthorized|forbidden|401|403|token|authentication|api key/.test(lower)) {
    return errorWithCode(message, 'OBJECT_AUTH_REQUIRED');
  }
  if (/not found|does not exist|404|no actor/.test(lower)) {
    return errorWithCode(message, 'OBJECT_NOT_FOUND');
  }
  return errorWithCode(message, 'OBJECT_UPSTREAM_ERROR');
}

function parseRawPayload(result) {
  if (isRecord(result?.structuredContent)) return result.structuredContent;
  const text = contentText(result);
  if (!text) throw errorWithCode('上游未返回可解析内容', 'OBJECT_UPSTREAM_ERROR');
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

function normalizeActorName(value) {
  const raw = textValue(value);
  if (!raw) return '';
  return raw.replace(/^([^~]+)~/, '$1/');
}

function isValidActorName(value) {
  if (!value || value.length > 256) return false;
  return /^[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)?$/.test(value);
}

function parseActorAddress(address) {
  const match = ACTOR_ADDRESS_RE.exec(String(address ?? '').trim());
  if (!match) throw errorWithCode('未知 Actor 地址', 'OBJECT_INVALID_REF');
  const actor = normalizeActorName(match[1]);
  if (!isValidActorName(actor)) throw errorWithCode('Actor 地址格式无效', 'OBJECT_INVALID_REF');
  return actor;
}

function candidateRefName(item) {
  if (!isRecord(item)) return '';
  const user = textValue(item.username);
  const name = textValue(item.name);
  if (user && name) return `${user}/${name}`;
  const full = normalizeActorName(item.actorFullName ?? item.fullName ?? '');
  if (full) return full;
  return normalizeActorName(textValue(item.actorId) || textValue(item.id) || name);
}

function candidateText(item, actorName) {
  const title = textValue(item.title) || actorName;
  const user = textValue(item.username);
  const desc = textValue(item.description) || textValue(item.readmeSummary);
  const author = user ? ` @${user}` : '';
  const suffix = desc ? ` — ${desc}` : '';
  return oneLine(`${title}${author}${suffix}`, 500);
}

function listCandidates(payload) {
  if (Array.isArray(payload)) return payload;
  if (!isRecord(payload)) return [];
  for (const key of ['items', 'actors', 'results', 'data']) {
    const value = payload[key];
    if (Array.isArray(value)) return value;
    if (isRecord(value) && Array.isArray(value.items)) return value.items;
  }
  return [];
}

function searchLimit(options) {
  const requested = Number(options && options.recallLimit);
  if (!Number.isFinite(requested) || requested <= 0) return 10;
  return Math.min(Math.floor(requested), 50);
}

async function runSearch(query, options, ctx) {
  const q = oneLine(query, 300);
  if (!q) throw new Error('query 不能为空');
  const limit = searchLimit(options);
  const raw = await ctx.mcp.call(SOURCE_SEARCH, { query: q, limit });
  if (raw?.isError) throw mapUpstreamError(upstreamError(raw));
  const payload = parseRawPayload(raw);
  const results = [];
  for (const item of listCandidates(payload)) {
    const actor = candidateRefName(item);
    if (!isValidActorName(actor)) continue;
    results.push({ ref: REF_PREFIX + actor, text: candidateText(item, actor) });
  }
  return results.slice(0, limit);
}

function searchFailure(error, startedAt) {
  const message = oneLine(error instanceof Error ? error.message : String(error), 300);
  return { ok: false, latencyMs: Date.now() - startedAt, error: { kind: 'api', message } };
}

function isEmptyPayload(payload) {
  if (payload === null || payload === undefined) return true;
  if (typeof payload === 'string') return payload.trim() === '';
  if (typeof payload !== 'object') return false;
  return Object.keys(payload).length === 0;
}

function unwrapDefinition(payload) {
  if (!isRecord(payload)) return payload;
  if (isRecord(payload.definition)) return payload.definition;
  if (isRecord(payload.actor)) return payload.actor;
  return payload;
}

function normalizeDetails(payload, actor) {
  const data = unwrapDefinition(payload);
  if (typeof data === 'string') return { actor, details: data };
  if (!isRecord(data)) throw errorWithCode('上游返回的 Actor 详情无效', 'OBJECT_UPSTREAM_ERROR');
  const keys = Object.keys(data);
  if (keys.length === 0) throw errorWithCode(`未找到 Actor ${actor}`, 'OBJECT_NOT_FOUND');
  if (keys.length === 1 && typeof data.text === 'string') return { actor, details: data.text };
  return data;
}

async function fetchActorDetails(actor, ctx) {
  const raw = await ctx.mcp.call(SOURCE_DETAILS, { actor });
  if (raw?.isError) throw mapUpstreamError(upstreamError(raw));
  const payload = parseRawPayload(raw);
  if (isEmptyPayload(payload)) throw errorWithCode(`未找到 Actor ${actor}`, 'OBJECT_NOT_FOUND');
  return normalizeDetails(payload, actor);
}

export const engine = {
  id: `gateway.search:${ADAPTER_ID}`,
  group: 'gateway.search',
  name: ADAPTER_ID,
  displayName: 'Sluicebox YouTube、Threads 与 Reddit Actor 搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['youtube transcript scraper', 'threads scraper', 'reddit data scraper'],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const startedAt = Date.now();
      try {
        const results = await runSearch(query, options, ctx);
        return { ok: true, latencyMs: Date.now() - startedAt, results };
      } catch (error) {
        return searchFailure(error, startedAt);
      }
    },
  },
};

export async function resolve(address, _meta, ctx) {
  const actor = parseActorAddress(address);
  const data = await fetchActorDetails(actor, ctx);
  return { type: 'actor', data };
}
