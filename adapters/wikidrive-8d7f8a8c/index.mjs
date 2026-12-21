const ADAPTER_ID = 'wikidrive-8d7f8a8c';
const SEARCH_ENGINE_ID = 'gateway.search:wikidrive';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const UUID_GLOBAL_RE = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const DOC_ID_RE = /\bDOC\[([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\]/gi;
const TEAM_SLUG_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,47}$/;
const AUTH_RE = /401|not authenticated|unauthori[sz]ed|oauth|access token|forbidden|403/i;
const NOT_FOUND_RE = /not found|no such|unknown|does not exist/i;

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function invalidRef() {
  return fail('OBJECT_INVALID_REF', '未知或格式错误的 WikiDrive 地址');
}

function upstreamText(result) {
  if (!Array.isArray(result?.content)) return '';
  return result.content
    .filter((part) => typeof part?.text === 'string')
    .map((part) => part.text)
    .join('\n');
}

function unwrap(result) {
  if (result?.isError) {
    const message = upstreamText(result).trim() || 'WikiDrive 上游工具返回错误';
    throw new Error(message);
  }
  const text = upstreamText(result).trim();
  let data = result?.structuredContent;
  if (data === undefined) {
    if (!text) {
      data = {};
    } else {
      try {
        data = JSON.parse(text);
      } catch {
        data = { text };
      }
    }
  }
  return { data, text };
}

function toRecord(data, text) {
  if (Array.isArray(data)) return { items: data };
  if (data && typeof data === 'object') return data;
  if (typeof data === 'string' && data.trim()) return { text: data };
  if (text) return { text };
  return {};
}

async function callTool(ctx, tool, args, signal) {
  if (!ctx?.mcp?.call) throw new Error('网关未提供 MCP 调用能力');
  return ctx.mcp.call(tool, args, { signal });
}

function parseChatAddress(address) {
  const match = /^chat=(workspace|team)=(.+)$/.exec(address);
  if (!match) return null;
  const [, kind, value] = match;
  if (kind === 'workspace') return UUID_RE.test(value) ? { workspace_id: value } : null;
  return TEAM_SLUG_RE.test(value) ? { team_slug: value } : null;
}

function parseReviewAddress(address) {
  const match = /^review=(.+)$/.exec(address);
  if (!match || !UUID_RE.test(match[1])) return null;
  return match[1];
}

async function readChat(selector, signal, ctx) {
  const result = await callTool(ctx, 'wikidrive_recall', { topic: 'general', ...selector }, signal);
  const { data, text } = unwrap(result);
  const record = toRecord(data, text);
  if (!Object.keys(record).length) {
    throw fail('OBJECT_NOT_FOUND', '未找到该聊天，或该聊天没有可读内容');
  }
  return { type: 'chat', data: record };
}

async function readReview(promptId, signal, ctx) {
  const result = await callTool(ctx, 'wikidrive_open', { prompt_id: promptId }, signal);
  const { data, text } = unwrap(result);
  const record = toRecord(data, text);
  if (!Object.keys(record).length) {
    throw fail('OBJECT_NOT_FOUND', '未找到该 WikiDrive 文档或提示词');
  }
  return { type: 'review', data: record };
}

async function resolveAddress(address, signal, ctx) {
  if (typeof address !== 'string') throw invalidRef();
  const chatSelector = parseChatAddress(address);
  if (chatSelector) return readChat(chatSelector, signal, ctx);
  const reviewId = parseReviewAddress(address);
  if (reviewId) return readReview(reviewId, signal, ctx);
  throw invalidRef();
}

function classifyObjectError(err) {
  if (err?.code) return err;
  const message = String(err?.message || err || '未知错误');
  if (AUTH_RE.test(message)) {
    return fail('OBJECT_AUTH_REQUIRED', `WikiDrive 需要有效的 OAuth 授权：${message}`);
  }
  if (NOT_FOUND_RE.test(message)) return fail('OBJECT_NOT_FOUND', message);
  return err instanceof Error ? err : new Error(message);
}

export async function resolve(address, context, ctx) {
  try {
    return await resolveAddress(address, context?.signal, ctx);
  } catch (err) {
    throw classifyObjectError(err);
  }
}

function normalizeQuery(query) {
  const value = typeof query === 'string' ? query.trim() : '';
  if (!value || value.length > 100) {
    throw new Error('查询词长度需为 1–100 个字符');
  }
  return value;
}

function collectIds(source) {
  const ids = [];
  const seen = new Set();
  const add = (raw) => {
    const id = String(raw).toLowerCase();
    if (UUID_RE.test(id) && !seen.has(id)) {
      seen.add(id);
      ids.push(id);
    }
  };
  for (const match of source.matchAll(DOC_ID_RE)) add(match[1]);
  for (const match of source.matchAll(UUID_GLOBAL_RE)) add(match[0]);
  return ids;
}

function singleLine(text, maxLength = 800) {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > maxLength ? `${line.slice(0, maxLength - 3)}...` : line;
}

function buildResults(result, recallLimit) {
  const { data, text } = unwrap(result);
  const serialized = JSON.stringify(data ?? null);
  const source = [text, serialized && serialized !== '{}' ? serialized : '']
    .filter(Boolean)
    .join('\n');
  const lines = source
    .split(/\r?\n/)
    .map((line) => singleLine(line))
    .filter(Boolean);
  const limit = Number.isInteger(recallLimit) && recallLimit > 0
    ? Math.min(recallLimit, 50)
    : 10;
  return collectIds(source).slice(0, limit).map((id) => {
    const line = lines.find((item) => item.toLowerCase().includes(id)) || lines[0] || id;
    return { ref: `${ADAPTER_ID}@review=${id}`, text: singleLine(line) };
  });
}

function searchErrorMessage(err) {
  const message = String(err?.message || err || 'WikiDrive 搜索失败');
  if (AUTH_RE.test(message)) return `WikiDrive 需要有效的 OAuth 授权：${message}`;
  return message;
}

export const engine = {
  id: SEARCH_ENGINE_ID,
  group: 'gateway.search',
  name: 'wikidrive',
  displayName: 'WikiDrive 文档',
  capabilities: () => [
    { category: 'general', requiresQuery: true, examples: ['release checklist'] },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const q = normalizeQuery(query);
        const result = await callTool(ctx, 'wikidrive_search', { query: q }, options?.signal);
        const results = buildResults(result, options?.recallLimit);
        return { ok: true, latencyMs: Math.max(1, Date.now() - started), results };
      } catch (err) {
        return {
          ok: false,
          latencyMs: Math.max(1, Date.now() - started),
          error: { kind: 'api', message: searchErrorMessage(err) },
        };
      }
    },
  },
};
