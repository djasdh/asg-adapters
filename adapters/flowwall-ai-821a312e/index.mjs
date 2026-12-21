const ADAPTER = 'flowwall-ai-821a312e';
const AUDIO_SKILL = 'mcp:flowwall-audio-voice-studio';
const DIRECTOR_SKILL = 'mcp:flowwall-director-craft';
const FINISH_SKILL = 'mcp:flowwall-hybrid-finishing';
const CANVAS_SKILL = 'mcp:flowwall-canvas-architect';

const AUTH_RE = /auth|oauth|unauthor|forbidden|401|token|bearer|login|sign\s*in|credential/i;
const SKILL_ID_RE = /^[a-z][a-z0-9_-]*:[A-Za-z0-9_./-]{1,200}$/;
const MODEL_ID_RE = /^[A-Za-z0-9_.-]{1,128}$/;
const FLOW_ID_RE = /^[A-Za-z0-9_.:-]{1,200}$/;

const VOICE_PUBLIC_KEYS = ['voices', 'tts_voices', 'items', 'results'];
const VOICE_MINE_KEYS = ['voices', 'my_voices', 'saved_voices', 'community_voices', 'items', 'results'];

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function oneLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function pickText(...values) {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return null;
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function enc(value) {
  return encodeURIComponent(String(value)).replace(/%3A/gi, ':');
}

function dec(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    throw fail('地址编码无效', 'OBJECT_INVALID_REF');
  }
}

function refAudioVoice(id) {
  return `${ADAPTER}@audio=voice:${enc(id)}`;
}

function refAudioCatalog(source) {
  return `${ADAPTER}@audio=voices:${source}`;
}

function refVideoModel(model) {
  return `${ADAPTER}@video=model:${enc(model)}`;
}

function refWorkflowSkill(id) {
  return `${ADAPTER}@workflow=skill:${enc(id)}`;
}

function refWorkflowFlow(id) {
  return `${ADAPTER}@workflow=flow:${enc(id)}`;
}

function labeled(label, title, desc) {
  const tail = desc ? `: ${desc}` : '';
  return oneLine(`${label} ${title}${tail}`);
}

function findArray(payload, keys) {
  if (Array.isArray(payload)) return payload;
  if (!isRecord(payload)) return null;
  const direct = keys.map((key) => payload[key]).find((value) => Array.isArray(value));
  if (direct) return direct;
  if (Array.isArray(payload.data)) return payload.data;
  if (isRecord(payload.data)) return findArray(payload.data, keys);
  return null;
}

function extractPayload(result) {
  if (result?.structuredContent != null) return result.structuredContent;
  const parts = Array.isArray(result?.content) ? result.content : [];
  const text = oneLine(parts.map((part) => (typeof part?.text === 'string' ? part.text : '')).join(' '));
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

function errorText(result) {
  const structured = result?.structuredContent;
  const fromStructured = oneLine(pickText(structured?.message, structured?.error));
  if (fromStructured) return fromStructured;
  const parts = Array.isArray(result?.content) ? result.content : [];
  const text = oneLine(parts.map((part) => part?.text || '').join(' '));
  return text || '上游工具返回错误';
}

async function callTool(name, args, ctx) {
  let result;
  try {
    result = await ctx.mcp.call(name, args);
  } catch (error) {
    const message = oneLine(error?.message || String(error));
    throw fail(`调用 ${name} 失败: ${message}`, AUTH_RE.test(message) ? 'OBJECT_AUTH_REQUIRED' : undefined);
  }
  if (result?.isError) {
    const message = errorText(result);
    throw fail(`${name}: ${message}`, AUTH_RE.test(message) ? 'OBJECT_AUTH_REQUIRED' : undefined);
  }
  const payload = extractPayload(result);
  if (payload == null) throw fail(`${name} 未返回可解析内容`);
  return payload;
}

function voiceRawId(voice) {
  return pickText(voice?.id, voice?.voice_id, voice?.voiceId, voice?.value, voice?.binding, voice?.identifier);
}

function voiceProvider(voice) {
  const raw = pickText(voice?.provider, voice?.source, voice?.scope, voice?.owner, voice?.type, voice?.catalog);
  return raw ? raw.toLowerCase() : '';
}

function voiceKey(voice, source) {
  const candidate = pickText(voice?.ref, voice?.binding, voiceRawId(voice));
  if (!candidate) return null;
  if (/^(elevenlabs|saved|published):/i.test(candidate)) return candidate;
  if (source === 'public') return `elevenlabs:${candidate}`;
  return /publish|community/i.test(voiceProvider(voice)) ? `published:${candidate}` : `saved:${candidate}`;
}

function voiceMatches(voice, source, id) {
  const key = voiceKey(voice, source);
  if (!key) return false;
  const raw = voiceRawId(voice);
  return key === id || raw === id || `elevenlabs:${raw}` === id || `saved:${raw}` === id || `published:${raw}` === id;
}

function voiceText(voice) {
  const parts = [
    pickText(voice?.name, voice?.display_name, voice?.displayName, voice?.title),
    pickText(voice?.language, voice?.locale),
    pickText(voice?.gender, voice?.accent),
    pickText(voice?.description, voice?.summary),
  ].filter(Boolean);
  return parts.join(' · ') || 'FlowWall 语音';
}

function voiceItem(voice, source) {
  const key = voiceKey(voice, source);
  if (!key) return null;
  return { ref: refAudioVoice(key), text: voiceText(voice), voice_id: key };
}

function voiceKeys(source) {
  return source === 'public' ? VOICE_PUBLIC_KEYS : VOICE_MINE_KEYS;
}

function voiceRows(payload, source) {
  return findArray(payload, voiceKeys(source)) || [];
}

function requireVoices(payload, source) {
  const rows = findArray(payload, voiceKeys(source));
  if (!rows) throw fail(`${source === 'public' ? 'list_tts_voices' : 'list_my_voices'} 响应中未找到声音数组`);
  return rows;
}

async function resolveVoiceCatalog(source, ctx) {
  const tool = source === 'public' ? 'list_tts_voices' : 'list_my_voices';
  const rows = requireVoices(await callTool(tool, {}, ctx), source);
  const items = rows.map((voice) => voiceItem(voice, source)).filter(Boolean);
  if (rows.length && !items.length) throw fail('声音目录缺少可识别的声音标识');
  return {
    type: 'audio',
    data: { source, total: rows.length, items },
    links: {
      guide: { ref: refWorkflowSkill(AUDIO_SKILL), text: 'FlowWall 音频与声音工作流' },
    },
  };
}

async function resolveVoice(encodedId, ctx) {
  const id = dec(encodedId);
  const preferred = id.startsWith('saved:') || id.startsWith('published:') ? 'mine' : 'public';
  const sources = preferred === 'mine' ? ['mine', 'public'] : ['public', 'mine'];
  for (const source of sources) {
    const tool = source === 'public' ? 'list_tts_voices' : 'list_my_voices';
    const rows = requireVoices(await callTool(tool, {}, ctx), source);
    const hit = rows.find((voice) => voiceMatches(voice, source, id));
    if (hit) {
      return {
        type: 'audio',
        data: { ...hit, voice_id: voiceKey(hit, source) },
        links: {
          guide: { ref: refWorkflowSkill(AUDIO_SKILL), text: 'FlowWall 音频与声音工作流' },
        },
      };
    }
  }
  throw fail(`未找到声音: ${id}`, 'OBJECT_NOT_FOUND');
}

async function resolveVideo(encodedModel, ctx) {
  const model = dec(encodedModel);
  if (!MODEL_ID_RE.test(model)) throw fail('视频模型标识格式无效', 'OBJECT_INVALID_REF');
  const data = await callTool('get_node_kind_details', { kind: 'video', model }, ctx);
  return {
    type: 'video',
    data,
    links: {
      director: { ref: refWorkflowSkill(DIRECTOR_SKILL), text: '视频导演与模型选型工作流' },
      finishing: { ref: refWorkflowSkill(FINISH_SKILL), text: '视频增强与交付工作流' },
    },
  };
}

async function resolveSkill(encodedId, ctx) {
  const id = dec(encodedId);
  if (!SKILL_ID_RE.test(id)) throw fail('工作流技能标识格式无效', 'OBJECT_INVALID_REF');
  const data = await callTool('get_skill', { skill_id: id }, ctx);
  return { type: 'workflow', data };
}

async function resolveFlow(encodedId, ctx) {
  const id = dec(encodedId);
  if (!FLOW_ID_RE.test(id)) throw fail('工作流画布标识格式无效', 'OBJECT_INVALID_REF');
  const data = await callTool('get_canvas', { flow_id: id, detail: 'compact' }, ctx);
  return {
    type: 'workflow',
    data,
    links: {
      guide: { ref: refWorkflowSkill(CANVAS_SKILL), text: 'FlowWall 画布结构工作流' },
    },
  };
}

export async function resolve(address, _options, ctx) {
  if (typeof address !== 'string') throw fail('地址必须是字符串', 'OBJECT_INVALID_REF');
  let match = /^audio=voices:(public|mine)$/.exec(address);
  if (match) return resolveVoiceCatalog(match[1], ctx);
  match = /^audio=voice:(.+)$/.exec(address);
  if (match) return resolveVoice(match[1], ctx);
  match = /^video=model:(.+)$/.exec(address);
  if (match) return resolveVideo(match[1], ctx);
  match = /^workflow=skill:(.+)$/.exec(address);
  if (match) return resolveSkill(match[1], ctx);
  match = /^workflow=flow:(.+)$/.exec(address);
  if (match) return resolveFlow(match[1], ctx);
  throw fail('未知的 FlowWall 地址', 'OBJECT_INVALID_REF');
}

function matchesQuery(query, parts) {
  const haystack = oneLine(parts.filter(Boolean).join(' ')).toLowerCase();
  return query.toLowerCase().split(/\s+/).every((token) => haystack.includes(token));
}

function extractSkills(payload) {
  const list = findArray(payload, ['skills', 'items', 'results']);
  if (list) return list;
  if (!Array.isArray(payload?.groups)) return [];
  return payload.groups.flatMap((group) => (Array.isArray(group?.skills) ? group.skills : []));
}

function skillResult(entry, query) {
  const id = pickText(entry?.id, entry?.skill_id, entry?.skillId, entry?.ref);
  if (!id || !SKILL_ID_RE.test(id)) return null;
  const title = oneLine(pickText(entry?.name, entry?.title) || id);
  const desc = oneLine(pickText(entry?.description, entry?.summary) || '');
  if (!matchesQuery(query, [id, title, desc, entry?.category])) return null;
  return { ref: refWorkflowSkill(id), text: labeled('工作流技能', title, desc) };
}

function skillResults(payload, query) {
  return extractSkills(payload).map((entry) => skillResult(entry, query)).filter(Boolean);
}

function isVideoGroup(group) {
  return group?.kind === 'video' || group?.id === 'video' || group?.name === 'video' || group?.type === 'video';
}

function videoModelsFrom(container) {
  if (!isRecord(container)) return null;
  for (const key of ['video', 'video_models', 'videoModels']) {
    if (Array.isArray(container[key])) return container[key];
  }
  if (!Array.isArray(container.models)) return null;
  return isVideoGroup(container) ? container.models : null;
}

function videoFromList(list) {
  const group = list.find(isVideoGroup);
  const fromGroup = videoModelsFrom(group);
  if (fromGroup) return fromGroup;
  const flat = list.filter((entry) => isVideoGroup(entry) && MODEL_ID_RE.test(pickText(entry?.id, entry?.model, entry?.model_id) || ''));
  return flat.length ? flat : null;
}

function videoFromRoot(root) {
  if (Array.isArray(root)) return videoFromList(root);
  const direct = videoModelsFrom(root);
  if (direct) return direct;
  for (const key of ['kinds', 'node_kinds', 'groups']) {
    const value = root?.[key];
    const found = Array.isArray(value) ? videoFromList(value) : videoModelsFrom(value);
    if (found) return found;
  }
  return null;
}

function videoModels(payload) {
  const roots = [payload, payload?.data];
  for (const root of roots) {
    if (!root) continue;
    const found = videoFromRoot(root);
    if (found) return found;
  }
  return [];
}

function videoResult(entry, query) {
  const id = pickText(entry?.id, entry?.model, entry?.model_id);
  if (!id || !MODEL_ID_RE.test(id)) return null;
  const title = oneLine(pickText(entry?.name, entry?.displayName, entry?.title) || id);
  const desc = oneLine(pickText(entry?.description, entry?.summary, entry?.best_for) || '');
  if (!matchesQuery(query, [id, title, desc, entry?.tier, entry?.provider])) return null;
  return { ref: refVideoModel(id), text: labeled('视频模型', title, desc) };
}

function videoResults(payload, query) {
  return videoModels(payload).map((entry) => videoResult(entry, query)).filter(Boolean);
}

function voiceSearchResult(voice, source, query) {
  const item = voiceItem(voice, source);
  if (!item) return null;
  if (!matchesQuery(query, [item.voice_id, item.text, voice?.provider, voice?.language])) return null;
  return { ref: item.ref, text: labeled('语音', item.text, '') };
}

function voiceResults(payload, source, query) {
  return voiceRows(payload, source).map((voice) => voiceSearchResult(voice, source, query)).filter(Boolean);
}

function flowResult(entry, query) {
  const id = pickText(entry?.id, entry?.flow_id, entry?.flowId);
  if (!id || !FLOW_ID_RE.test(id)) return null;
  const title = oneLine(pickText(entry?.name, entry?.title) || id);
  const desc = oneLine(pickText(entry?.description, entry?.summary) || '');
  if (!matchesQuery(query, [id, title, desc])) return null;
  return { ref: refWorkflowFlow(id), text: labeled('工作流画布', title, desc) };
}

function flowResults(payload, query) {
  const rows = findArray(payload, ['flows', 'items', 'results']) || [];
  return rows.map((entry) => flowResult(entry, query)).filter(Boolean);
}

function resultLimit(options) {
  const value = Number(options?.recallLimit);
  if (Number.isFinite(value) && value > 0) return Math.min(Math.trunc(value), 50);
  return 20;
}

export const engine = {
  id: 'gateway.search:flowwall-ai-821a312e',
  group: 'gateway.search',
  name: 'flowwall-ai-821a312e',
  displayName: 'FlowWall AI',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['video', 'storyboard', 'voice'],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      const q = oneLine(query);
      if (!q) {
        return { ok: false, latencyMs: Date.now() - started, error: { kind: 'api', message: '查询不能为空' } };
      }
      try {
        const [skillsPayload, kindsPayload, voicesPayload, flowsPayload] = await Promise.all([
          callTool('list_skills', { query: q }, ctx),
          callTool('list_node_kinds', {}, ctx),
          callTool('list_tts_voices', {}, ctx),
          callTool('list_flows', {}, ctx),
        ]);
        const hits = [
          ...skillResults(skillsPayload, q),
          ...videoResults(kindsPayload, q),
          ...voiceResults(voicesPayload, 'public', q),
          ...flowResults(flowsPayload, q),
        ];
        const unique = [...new Map(hits.map((hit) => [hit.ref, hit])).values()];
        return {
          ok: true,
          latencyMs: Date.now() - started,
          results: unique.slice(0, resultLimit(options)),
        };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: oneLine(error?.message || '搜索失败') },
        };
      }
    },
  },
};
