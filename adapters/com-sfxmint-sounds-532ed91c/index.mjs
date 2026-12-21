const ADAPTER_ID = 'com-sfxmint-sounds-532ed91c';
const ENGINE_NAME = ADAPTER_ID;
const SEARCH_TOOL = 'search_sounds';
const SOUND_TOOL = 'get_sound';
const SET_TOOL = 'get_sound_set';
const ID_KEYS = ['id', 'sound_id', 'soundId', 'slug'];
const SEARCH_KEYS = ['results', 'candidates', 'sounds', 'items', 'matches'];

function oneLine(value) {
  if (value === null || value === undefined) return '';
  return String(value).replace(/\s+/g, ' ').trim();
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function objectError(message, code) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function invalidRef() {
  return objectError('地址格式无效，应为 sound=<id> 或 set=<id>', 'OBJECT_INVALID_REF');
}

function soundRef(id) {
  return `${ADAPTER_ID}@sound=${encodeURIComponent(id)}`;
}

function textParts(result) {
  const parts = [];
  if (!result) return parts;
  const content = result.content;
  if (!Array.isArray(content)) return parts;
  for (const part of content) {
    if (part && part.type === 'text' && typeof part.text === 'string') {
      parts.push(part.text);
    }
  }
  return parts;
}

function hasContent(value) {
  if (value === null || value === undefined) return false;
  if (typeof value !== 'object') return true;
  return Object.keys(value).length > 0;
}

function parseJsonText(text) {
  const raw = text.trim();
  const match = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(raw);
  const source = match ? match[1] : raw;
  try {
    return JSON.parse(source);
  } catch (error) {
    throw new Error('上游返回内容不是可解析的 JSON');
  }
}

function parseResult(result) {
  const structured = result ? result.structuredContent : null;
  if (hasContent(structured)) return structured;
  const text = textParts(result)[0];
  if (!text) throw new Error('上游返回空内容');
  return parseJsonText(text);
}

async function callTool(ctx, name, args) {
  const result = await ctx.mcp.call(name, args);
  if (result && result.isError) {
    const message = textParts(result).join(' ').trim();
    throw new Error(message || `上游工具 ${name} 调用失败`);
  }
  return parseResult(result);
}

function errorMessage(err) {
  if (err && typeof err.message === 'string' && err.message.trim()) {
    return oneLine(err.message);
  }
  return oneLine(err) || '上游调用失败';
}

function firstValue(obj, keys) {
  for (const key of keys) {
    const value = obj[key];
    if (value !== null && value !== undefined && value !== '') return value;
  }
  return null;
}

function field(record, keys, fallback) {
  const value = firstValue(record, keys);
  return value === null ? fallback : value;
}

function normalizeId(value) {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? String(value) : '';
  }
  if (typeof value !== 'string') return '';
  const text = value.trim();
  if (text === '' || text.includes('@') || /\s/.test(text)) return '';
  return text;
}

function idFromUrl(value) {
  if (typeof value !== 'string') return '';
  const match = /\/dl\/([^/?#]+)\.(?:mp3|wav|ogg)(?:[?#]|$)/i.exec(value);
  return match ? match[1] : '';
}

function idOrUrl(value, url) {
  const direct = normalizeId(value);
  if (direct) return direct;
  return normalizeId(idFromUrl(url));
}

function candidateId(item) {
  if (typeof item === 'string') return idOrUrl(item, item);
  if (!isPlainObject(item)) return '';
  const nested = isPlainObject(item.sound) ? item.sound : {};
  const direct = firstValue(item, ID_KEYS);
  const value = direct === null ? firstValue(nested, ID_KEYS) : direct;
  const link = field(item, ['url', 'preview_url', 'page_url'], '');
  return idOrUrl(value, link);
}

function formatDuration(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '';
  if (value < 1000) return `${Math.round(value)}ms`;
  return `${(value / 1000).toFixed(2)}s`;
}

function renderSound(record, id) {
  if (typeof record === 'string') return oneLine(record) || id;
  if (!isPlainObject(record)) return id;
  const text = [
    field(record, ['name', 'title', 'label'], id),
    field(record, ['description', 'summary'], ''),
    formatDuration(firstValue(record, ['duration_ms', 'durationMs', 'duration'])),
    field(record, ['page_url', 'pageUrl', 'url'], '')
  ].map(oneLine).filter(Boolean).join(' — ');
  return text || id;
}

function soundText(item, id) {
  const nested = isPlainObject(item) ? item.sound : null;
  const record = isPlainObject(nested) ? nested : item;
  return renderSound(record, id);
}

function extractSearchCandidates(payload) {
  if (Array.isArray(payload)) return payload;
  if (!isPlainObject(payload)) return [];
  for (const key of SEARCH_KEYS) {
    const value = payload[key];
    if (Array.isArray(value)) return value;
  }
  return [];
}

function positiveInt(value) {
  return Number.isInteger(value) && value > 0 ? value : 0;
}

function recallLimitOf(options) {
  if (!options) return 0;
  return positiveInt(options.recallLimit);
}

function buildSearchResults(list, recallLimit) {
  const limit = positiveInt(recallLimit) || list.length;
  const results = [];
  for (const item of list) {
    if (results.length >= limit) break;
    const id = candidateId(item);
    if (id) results.push({ ref: soundRef(id), text: soundText(item, id) });
  }
  return results;
}

function decodeId(raw) {
  try {
    const id = decodeURIComponent(raw);
    if (!id || /[\s@]/.test(id)) return '';
    return id;
  } catch (error) {
    return '';
  }
}

function parseAddress(address) {
  if (typeof address !== 'string') throw invalidRef();
  const match = /^(sound|set)=(.+)$/.exec(address);
  if (!match) throw invalidRef();
  const id = decodeId(match[2]);
  if (!id) throw invalidRef();
  return { type: match[1], id };
}

function unwrapSingle(payload, keys) {
  if (!isPlainObject(payload)) return payload;
  const names = Object.keys(payload);
  if (names.length === 1 && keys.includes(names[0])) return payload[names[0]];
  return payload;
}

async function resolveSound(id, ctx) {
  const payload = await callTool(ctx, SOUND_TOOL, { id });
  const data = unwrapSingle(payload, ['sound']);
  if (!isPlainObject(data)) throw objectError('未找到指定音效', 'OBJECT_NOT_FOUND');
  return { type: 'sound', data };
}

async function resolveSet(id, ctx) {
  const payload = await callTool(ctx, SET_TOOL, { id });
  const data = unwrapSingle(payload, ['set']);
  if (!isPlainObject(data)) throw objectError('未找到指定音效集', 'OBJECT_NOT_FOUND');
  return { type: 'set', data };
}

function normalizeObjectError(err) {
  const code = err && typeof err.code === 'string' ? err.code : '';
  if (code.startsWith('OBJECT_')) return err;
  const message = errorMessage(err);
  if (/not[\s_-]*found|unknown|404|不存在|未找到/i.test(message)) {
    return objectError(message, 'OBJECT_NOT_FOUND');
  }
  if (/rate.?limit|too many|429|限额|上限/i.test(message)) {
    return objectError(message, 'OBJECT_RATE_LIMITED');
  }
  if (/unauthori[sz]ed|forbidden|401|403|api.?key|凭据/i.test(message)) {
    return objectError(message, 'OBJECT_AUTH_REQUIRED');
  }
  return objectError(message, 'OBJECT_UNAVAILABLE');
}

export async function resolve(address, _options, ctx) {
  try {
    const parsed = parseAddress(address);
    if (parsed.type === 'sound') return await resolveSound(parsed.id, ctx);
    return await resolveSet(parsed.id, ctx);
  } catch (err) {
    throw normalizeObjectError(err);
  }
}

export const engine = {
  id: `gateway.search:${ENGINE_NAME}`,
  group: 'gateway.search',
  name: ENGINE_NAME,
  displayName: 'SFXMint 音效搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: [
        'short soft click for a UI button',
        'retro game coin pickup',
        'gentle error notification chime'
      ]
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const text = typeof query === 'string' ? query.trim() : '';
        if (!text) throw new Error('搜索词不能为空');
        const payload = await callTool(ctx, SEARCH_TOOL, { query: text });
        const list = extractSearchCandidates(payload);
        const results = buildSearchResults(list, recallLimitOf(options));
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (err) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: errorMessage(err) }
        };
      }
    }
  }
};
