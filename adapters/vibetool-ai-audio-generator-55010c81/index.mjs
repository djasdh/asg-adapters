const ADAPTER_ID = 'vibetool-ai-audio-generator-55010c81';
const LIST_KEYS = ['items', 'results', 'voices', 'models', 'categories', 'clones', 'audio', 'audios', 'records', 'list', 'entries'];

function fail(message, code) {
  return Object.assign(new Error(message), code ? { code } : {});
}

function oneLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function contentText(result) {
  const content = result?.content;
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .filter(part => part && part.type === 'text' && typeof part.text === 'string')
    .map(part => part.text)
    .join('\n');
}

function readError(result) {
  const text = oneLine(contentText(result) || JSON.stringify(result?.structuredContent ?? '')).slice(0, 300);
  const auth = /(401|403|unauthor|forbidden|api[-_ ]?key|bearer|credential|invalid token|plan|subscription)/i.test(text);
  const code = auth ? 'OBJECT_AUTH_REQUIRED' : 'OBJECT_UNAVAILABLE';
  return fail(`上游读取失败${text ? `：${text}` : ''}`, code);
}

function parseResult(result) {
  const structured = result?.structuredContent;
  if (structured !== undefined && structured !== null) return structured;
  const text = contentText(result);
  if (!text) throw fail('上游返回为空', 'OBJECT_UNAVAILABLE');
  try {
    return JSON.parse(text);
  } catch {
    throw fail('上游返回不是可解析的 JSON', 'OBJECT_UNAVAILABLE');
  }
}

async function callRead(ctx, tool) {
  try {
    const result = await ctx.mcp.call(tool, {});
    if (!result) throw fail('上游未返回结果', 'OBJECT_UNAVAILABLE');
    if (result.isError) throw readError(result);
    return parseResult(result);
  } catch (error) {
    if (error?.code === 'OBJECT_AUTH_REQUIRED' || error?.code === 'OBJECT_UNAVAILABLE') throw error;
    throw fail(`调用上游失败：${oneLine(error?.message || error)}`, 'OBJECT_UNAVAILABLE');
  }
}

function extractList(raw, depth = 0) {
  if (Array.isArray(raw)) return raw;
  if (!raw || typeof raw !== 'object' || depth > 2) return null;
  for (const key of LIST_KEYS) {
    if (Array.isArray(raw[key])) return raw[key];
  }
  for (const key of ['data', 'result', 'payload']) {
    const found = extractList(raw[key], depth + 1);
    if (found) return found;
  }
  return null;
}

function requireList(raw) {
  const items = extractList(raw);
  if (!items) throw fail('上游返回中未找到列表字段', 'OBJECT_UNAVAILABLE');
  return items;
}

function listEnvelope(raw) {
  return { items: requireList(raw) };
}

function ensureObject(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw fail('上游账号状态不是对象', 'OBJECT_UNAVAILABLE');
  }
  return raw;
}

const ROUTES = {
  'api=status': { type: 'api', tool: 'get_account_status', list: false },
  'audio=library': { type: 'audio', tool: 'list_my_audio', list: true },
  'voice=all': { type: 'voice', tool: 'list_voices', list: true },
  'speech-model=all': { type: 'speech-model', tool: 'list_speech_models', list: true },
  'voice-category=all': { type: 'voice-category', tool: 'list_voice_categories', list: true },
  'voice-clone=mine': { type: 'voice-clone', tool: 'list_my_voice_clones', list: true }
};

export async function resolve(address, { signal } = {}, ctx) {
  if (signal?.aborted) throw fail('读取已取消', 'OBJECT_UNAVAILABLE');
  const route = ROUTES[address];
  if (!route) throw fail('未知地址', 'OBJECT_INVALID_REF');
  const raw = await callRead(ctx, route.tool);
  const data = route.list ? listEnvelope(raw) : ensureObject(raw);
  return { type: route.type, data };
}

function toCandidates(items, kind, suffix) {
  const ref = `${ADAPTER_ID}@${suffix}`;
  return items.map(item => ({ kind, ref, item }));
}

async function collectSearchItems(ctx) {
  const [voices, models] = await Promise.all([
    callRead(ctx, 'list_voices'),
    callRead(ctx, 'list_speech_models')
  ]);
  return [
    ...toCandidates(requireList(voices), '语音', 'voice=all'),
    ...toCandidates(requireList(models), '模型', 'speech-model=all')
  ];
}

function matches(text, tokens) {
  const haystack = text.toLowerCase();
  return tokens.every(token => haystack.includes(token));
}

function recallLimit(options) {
  const value = Number(options?.recallLimit);
  if (!Number.isFinite(value) || value <= 0) return 10;
  return Math.min(Math.floor(value), 50);
}

function formatCandidate(candidate) {
  const body = oneLine(JSON.stringify(candidate.item));
  return { ref: candidate.ref, text: `${candidate.kind} ${body}`.slice(0, 600) };
}

export const engine = {
  id: 'gateway.search:vibetool-ai-audio-generator-55010c81',
  group: 'gateway.search',
  name: 'vibetool-audio',
  displayName: 'VibeTool 语音与模型',
  capabilities: () => [{ category: 'general', requiresQuery: true, examples: ['female', 'English', 'model'] }],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const startedAt = Date.now();
      const normalized = oneLine(query);
      if (!normalized) {
        return { ok: false, latencyMs: Date.now() - startedAt, error: { kind: 'api', message: '查询不能为空' } };
      }
      try {
        if (options?.signal?.aborted) throw fail('搜索已取消', 'OBJECT_UNAVAILABLE');
        const candidates = await collectSearchItems(ctx);
        if (options?.signal?.aborted) throw fail('搜索已取消', 'OBJECT_UNAVAILABLE');
        const tokens = normalized.toLowerCase().split(' ').filter(Boolean);
        const results = candidates
          .map(formatCandidate)
          .filter(result => matches(result.text, tokens))
          .slice(0, recallLimit(options));
        return { ok: true, latencyMs: Date.now() - startedAt, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - startedAt,
          error: { kind: 'api', message: oneLine(error?.message || error) || '搜索失败' }
        };
      }
    }
  }
};
