const ADAPTER_ID = 'drawever-4ac9abce';
const VOICE_PREFIX = `${ADAPTER_ID}@voice=`;
const LIST_VOICES_SOURCE = 'drawever_list_voices';
const GET_CREDITS_SOURCE = 'drawever_get_credits';

function objectError(message, code = 'OBJECT_INVALID_REF') {
  return Object.assign(new Error(message), { code });
}

function responseText(result) {
  const part = result?.content?.find?.((item) => item.type === 'text' && typeof item.text === 'string');
  return part ? part.text : '';
}

function parseVoices(text) {
  const lines = String(text || '').split(/\r?\n/).map((line) => line.trim());
  if (!lines.length || !/^\d+\s+voices?:$/.test(lines[0])) return [];
  const voices = [];
  for (let i = 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line || line.startsWith('Set language too')) break;
    voices.push(line);
  }
  return voices;
}

function upstreamError(result, authSensitive = false) {
  const message = responseText(result) || 'Drawever 上游读取失败';
  const authPattern = /No Drawever API key|API_KEY_REQUIRED|INVALID_API_KEY|PAID_ACCOUNT_REQUIRED/i;
  if (authSensitive && authPattern.test(message)) {
    return objectError(message, 'OBJECT_AUTH_REQUIRED');
  }
  return new Error(message);
}

function callUpstream(ctx, source, args, signal) {
  return signal ? ctx.mcp.call(source, args, { signal }) : ctx.mcp.call(source, args);
}

async function fetchAllVoices(ctx, signal) {
  const result = await callUpstream(ctx, LIST_VOICES_SOURCE, {}, signal);
  if (result?.isError) throw upstreamError(result);
  return parseVoices(responseText(result));
}

function decodeVoiceId(raw) {
  try {
    const id = decodeURIComponent(raw);
    if (!id) throw new Error('empty');
    return id;
  } catch {
    throw objectError('音色地址无效');
  }
}

async function fetchVoice(id, ctx, signal) {
  const result = await callUpstream(ctx, LIST_VOICES_SOURCE, { search: id }, signal);
  if (result?.isError) throw upstreamError(result);
  const voices = parseVoices(responseText(result));
  if (!voices.includes(id)) {
    throw objectError(`未找到音色 ${id}`, 'OBJECT_NOT_FOUND');
  }
  return { type: 'voice', data: { id } };
}

function readCredits(result) {
  const credits = result?.structuredContent?.credits;
  if (typeof credits === 'number' && Number.isFinite(credits)) return credits;
  const match = /(\d+)\s+credits?\s+left/i.exec(responseText(result));
  if (!match) return null;
  return Number(match[1]);
}

async function fetchAccount(ctx, signal) {
  const result = await callUpstream(ctx, GET_CREDITS_SOURCE, {}, signal);
  if (result?.isError) throw upstreamError(result, true);
  const credits = readCredits(result);
  if (credits === null) throw new Error('Drawever 余额响应无法解析');
  return { type: 'account', data: { credits } };
}

export async function resolve(address, { signal } = {}, ctx) {
  if (typeof address !== 'string') throw objectError('未知地址');
  const voice = /^voice=(.+)$/.exec(address);
  if (voice) return fetchVoice(decodeVoiceId(voice[1]), ctx, signal);
  if (address === 'account=me') return fetchAccount(ctx, signal);
  throw objectError('未知地址');
}

function matchesQuery(id, tokens) {
  const lower = id.toLowerCase();
  return tokens.every((token) => lower.includes(token));
}

function candidateOf(id) {
  return {
    ref: `${VOICE_PREFIX}${encodeURIComponent(id)}`,
    text: `${id} — Drawever TTS 音色`,
  };
}

function searchLimit(options) {
  const wanted = Number(options?.recallLimit);
  if (!Number.isFinite(wanted) || wanted < 1) return 20;
  return Math.min(Math.floor(wanted), 50);
}

export const engine = {
  id: 'gateway.search:drawever-4ac9abce',
  group: 'gateway.search',
  name: 'drawever-4ac9abce',
  displayName: 'Drawever 音色目录',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: ['Chinese', 'female', 'narrator'],
  }],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const tokens = String(query ?? '').trim().toLowerCase().split(/\s+/).filter(Boolean);
        if (!tokens.length) {
          return { ok: true, latencyMs: Date.now() - started, results: [] };
        }
        const voices = await fetchAllVoices(ctx, options?.signal);
        const results = voices
          .filter((id) => matchesQuery(id, tokens))
          .slice(0, searchLimit(options))
          .map(candidateOf);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (err) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: err?.message || String(err) },
        };
      }
    },
  },
};
