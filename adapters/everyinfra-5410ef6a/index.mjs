const ADAPTER = 'everyinfra-5410ef6a';
const TOOLS = Object.freeze({
  catalog: 'everyinfra_capabilities',
  call: 'everyinfra_call',
  job: 'everyinfra_job',
});
const API_REF = /^api=([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/;
const TRANSCRIPT_REF = /^transcript=([a-z]+):(.+)$/;
const PART = /^[A-Za-z0-9_.-]+$/;
const PENDING = new Set(['queued', 'pending', 'running', 'in_progress', 'processing']);
const FAILED = new Set(['failed', 'cancelled', 'canceled', 'expired', 'error']);
const TRANSCRIPT_ACTIONS = Object.freeze({
  youtube: 'transcript',
  tiktok: 'transcript',
  douyin: 'transcript',
  bilibili: 'subtitles',
  twitter: 'video_transcript',
  reddit: 'post_transcript',
  facebook: 'post_transcript',
  linkedin: 'transcript',
  youku: 'transcript',
});

function makeError(code, message, cause) {
  const error = new Error(message);
  error.code = code;
  if (cause !== undefined) error.cause = cause;
  return error;
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function text(value) {
  return typeof value === 'string' ? value : '';
}

function oneLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function errorMessage(result) {
  const chunks = [];
  if (Array.isArray(result?.content)) {
    for (const part of result.content) {
      if (part && typeof part.text === 'string') chunks.push(part.text);
    }
  }
  if (chunks.length === 0 && result?.message) chunks.push(String(result.message));
  return oneLine(chunks.join(' ').slice(0, 800)) || '上游工具返回错误';
}

function classify(message) {
  if (/401|403|unauthor|api[\s_-]?key|credential|bearer|token/i.test(message)) {
    return 'OBJECT_AUTH_REQUIRED';
  }
  if (/404|not found|no such/i.test(message)) return 'OBJECT_NOT_FOUND';
  return 'UPSTREAM_ERROR';
}

function parseResult(result) {
  if (!result) throw makeError('UPSTREAM_ERROR', '上游未返回结果');
  if (result.isError) {
    const message = errorMessage(result);
    throw makeError(classify(message), message);
  }
  if (result.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }
  const part = Array.isArray(result.content)
    ? result.content.find((entry) => entry && typeof entry.text === 'string')
    : null;
  if (!part) throw makeError('UPSTREAM_ERROR', '上游响应缺少可解析内容');
  try {
    return JSON.parse(part.text);
  } catch (cause) {
    throw makeError('UPSTREAM_ERROR', '上游文本内容不是 JSON', cause);
  }
}

async function callTool(name, args, ctx) {
  let result;
  try {
    result = await ctx.mcp.call(name, args);
  } catch (cause) {
    const message = oneLine(cause?.message || String(cause));
    throw makeError(classify(message), message, cause);
  }
  return parseResult(result);
}

function parseKey(key) {
  const match = /^([A-Za-z0-9_.-]+)[/:]([A-Za-z0-9_.-]+)$/.exec(key);
  return match ? [match[1], match[2]] : ['', ''];
}

function validParts(platform, action) {
  return PART.test(platform) && PART.test(action);
}

function normalizeCapability(capability, fallbackPlatform) {
  if (typeof capability === 'string') {
    const [platform, action] = parseKey(capability);
    if (!validParts(platform, action)) return null;
    return { entry: { platform, action }, platform, action, description: capability };
  }
  if (!isObject(capability)) return null;

  const key = text(capability.key ?? capability.endpoint ?? capability.capability ?? capability.id);
  let platform = text(
    capability.platform ??
      capability.platform_id ??
      capability.platformId ??
      fallbackPlatform ??
      capability.platform?.id ??
      capability.platform?.name,
  );
  let action = text(capability.action ?? capability.action_id ?? capability.actionId ?? capability.name);
  if (!platform || !action) {
    const [fromKeyPlatform, fromKeyAction] = parseKey(key);
    if (!platform) platform = fromKeyPlatform;
    if (!action) action = fromKeyAction;
  }
  if (!validParts(platform, action)) return null;

  const description =
    text(capability.description ?? capability.summary ?? capability.label ?? capability.title) ||
    `${platform}/${action}`;
  return { entry: capability, platform, action, description };
}

function flattenPlatforms(platforms) {
  const output = [];
  for (const platform of platforms) {
    if (!isObject(platform)) continue;
    const id = text(platform.id ?? platform.platform ?? platform.name);
    const actions = Array.isArray(platform.actions)
      ? platform.actions
      : Array.isArray(platform.capabilities)
        ? platform.capabilities
        : [];
    for (const action of actions) {
      output.push(isObject(action) ? { ...action, platform: action.platform ?? id } : action);
    }
  }
  return output;
}

function catalogArray(payload) {
  const root = isObject(payload?.data) ? payload.data : payload;
  if (Array.isArray(root?.capabilities)) return root.capabilities;
  if (Array.isArray(root?.platforms)) return flattenPlatforms(root.platforms);
  throw makeError('UPSTREAM_ERROR', '能力目录响应缺少 capabilities 或 platforms 数组');
}

async function loadCatalog(ctx) {
  const payload = await callTool(TOOLS.catalog, {}, ctx);
  const seen = new Set();
  const items = [];
  for (const capability of catalogArray(payload)) {
    const item = normalizeCapability(capability);
    if (!item) continue;
    const id = `${item.platform}/${item.action}`.toLowerCase();
    if (seen.has(id)) continue;
    seen.add(id);
    items.push(item);
  }
  if (items.length === 0) throw makeError('UPSTREAM_ERROR', '能力目录为空或响应结构无法识别');
  return items;
}

async function resolveApi(match, ctx) {
  const platform = match[1].toLowerCase();
  const action = match[2].toLowerCase();
  const items = await loadCatalog(ctx);
  const hit = items.find(
    (item) => item.platform.toLowerCase() === platform && item.action.toLowerCase() === action,
  );
  if (!hit) throw makeError('OBJECT_NOT_FOUND', `能力目录中未找到接口 ${platform}/${action}`);
  return {
    type: 'api',
    data: {
      ...hit.entry,
      platform: hit.platform,
      action: hit.action,
      description: hit.description,
    },
  };
}

function jobState(payload) {
  const root = isObject(payload?.data) ? payload.data : payload;
  const jobId = text(payload?.job_id) || text(root?.job_id);
  const status = (text(payload?.status) || text(root?.status)).toLowerCase();
  return { jobId, status };
}

function isSettled(state) {
  if (!state.jobId) return true;
  if (!state.status) return false;
  return !PENDING.has(state.status);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function settleJob(payload, ctx) {
  let current = payload;
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const state = jobState(current);
    if (FAILED.has(state.status)) {
      throw makeError('UPSTREAM_ERROR', `上游异步任务状态为 ${state.status}`);
    }
    if (isSettled(state)) return current;
    await sleep(1500);
    current = await callTool(TOOLS.job, { job_id: state.jobId }, ctx);
  }
  throw makeError('UPSTREAM_ERROR', '上游异步任务未在轮询窗口内完成');
}

function decodeTranscript(match) {
  const platform = match[1];
  if (!Object.prototype.hasOwnProperty.call(TRANSCRIPT_ACTIONS, platform)) {
    throw makeError('OBJECT_INVALID_REF', `不支持的字幕平台：${platform}`);
  }
  let url;
  try {
    url = decodeURIComponent(match[2]);
  } catch (cause) {
    throw makeError('OBJECT_INVALID_REF', '字幕地址中的 URL 编码无效', cause);
  }
  if (!/^https?:\/\//i.test(url)) {
    throw makeError('OBJECT_INVALID_REF', '字幕地址必须包含 http(s) URL');
  }
  return { platform, url };
}

async function resolveTranscript(match, ctx) {
  const { platform, url } = decodeTranscript(match);
  const payload = await callTool(
    TOOLS.call,
    { platform, action: TRANSCRIPT_ACTIONS[platform], params: { url } },
    ctx,
  );
  const result = await settleJob(payload, ctx);
  return { type: 'transcript', data: { platform, url, result } };
}

export async function resolve(address, { signal, version }, ctx) {
  void signal;
  void version;
  const apiMatch = API_REF.exec(address);
  if (apiMatch) return resolveApi(apiMatch, ctx);
  const transcriptMatch = TRANSCRIPT_REF.exec(address);
  if (transcriptMatch) return resolveTranscript(transcriptMatch, ctx);
  throw makeError('OBJECT_INVALID_REF', '未知的 EveryInfra 对象地址');
}

function scoreItem(item, tokens) {
  const haystack = oneLine(`${item.platform} ${item.action} ${item.description}`).toLowerCase();
  let score = 0;
  for (const token of tokens) {
    if (!haystack.includes(token)) return 0;
    score += haystack.split(token).length - 1;
  }
  return score;
}

function toSearchResults(ranked) {
  return ranked.map(({ item }) => ({
    ref: `${ADAPTER}@api=${item.platform}/${item.action}`,
    text: oneLine(`${item.platform}/${item.action} — ${item.description}`),
  }));
}

export const engine = {
  id: 'gateway.search:everyinfra-5410ef6a',
  group: 'gateway.search',
  name: 'everyinfra-5410ef6a',
  displayName: 'EveryInfra 接口目录',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['YouTube 视频字幕', '小红书 笔记搜索', 'Amazon product search'],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const normalized = oneLine(query).toLowerCase();
        if (!normalized) throw makeError('OBJECT_INVALID_REF', '搜索词不能为空');
        const tokens = normalized.split(/\s+/).filter(Boolean);
        const requested = Number(options?.recallLimit);
        const limit = Math.max(1, Math.min(Number.isFinite(requested) ? requested : 10, 20));
        const items = await loadCatalog(ctx);
        const ranked = items
          .map((item) => ({ item, score: scoreItem(item, tokens) }))
          .filter((entry) => entry.score > 0)
          .sort((left, right) => right.score - left.score)
          .slice(0, limit);
        return { ok: true, latencyMs: Date.now() - started, results: toSearchResults(ranked) };
      } catch (cause) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: oneLine(cause?.message || 'EveryInfra 目录搜索失败') },
        };
      }
    },
  },
};
