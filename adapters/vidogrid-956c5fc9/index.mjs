const ADDRESS_PATTERN = /^(image|video|music-track)=([A-Za-z0-9][A-Za-z0-9._:-]{0,127})$/;
const WRAPPER_KEYS = ['task', 'data', 'result'];
const KIND_KEYS = [
  'type',
  'kind',
  'media_type',
  'mediaType',
  'mime_type',
  'mimeType',
  'content_type',
  'contentType',
  'output_type',
  'outputType',
  'modality',
  'asset_type',
  'assetType'
];
const LIST_KEYS = ['outputs', 'media', 'assets', 'files', 'results', 'result'];
const AUTH_PATTERN = /auth|unauthor|401|oauth|sign[\s_-]?in|login|token|permission/i;
const NOT_FOUND_PATTERN = /not[\s_-]?found|404|unknown task|no such|does not exist/i;

function errorWithCode(message, code) {
  return Object.assign(new Error(message), { code });
}

function isRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function parseAddress(address) {
  if (typeof address !== 'string') {
    throw errorWithCode('地址必须是字符串', 'OBJECT_INVALID_REF');
  }
  const match = ADDRESS_PATTERN.exec(address);
  if (!match) {
    throw errorWithCode('地址格式应为 image=<id>、video=<id> 或 music-track=<id>', 'OBJECT_INVALID_REF');
  }
  return { type: match[1], id: match[2] };
}

function resultText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  return content
    .map((part) => (typeof part?.text === 'string' ? part.text : ''))
    .join('\n')
    .trim();
}

function classifyMessage(message) {
  if (AUTH_PATTERN.test(message)) return 'OBJECT_AUTH_REQUIRED';
  if (NOT_FOUND_PATTERN.test(message)) return 'OBJECT_NOT_FOUND';
  return 'UPSTREAM_ERROR';
}

function toolFailure(result) {
  const message = resultText(result) || 'VidoGrid 工具返回错误';
  throw errorWithCode(message, classifyMessage(message));
}

function parseJsonObject(text) {
  if (!text) return null;
  try {
    const value = JSON.parse(text);
    return isRecord(value) ? value : null;
  } catch {
    return null;
  }
}

function parsePayload(result) {
  if (result?.isError) toolFailure(result);
  const structured = result?.structuredContent;
  if (isRecord(structured)) return structured;
  const parsed = parseJsonObject(resultText(result));
  if (!parsed) {
    throw errorWithCode('VidoGrid 返回了空内容或无法解析的内容', 'UPSTREAM_ERROR');
  }
  return parsed;
}

function hasTaskIdentity(node) {
  return node.id != null || node.task_id != null || node.taskId != null || node.status != null;
}

function unwrapTask(payload) {
  let node = payload;
  for (let depth = 0; depth < 3; depth += 1) {
    if (!isRecord(node) || hasTaskIdentity(node)) break;
    const next = WRAPPER_KEYS.map((key) => node[key]).find(isRecord);
    if (!next) break;
    node = next;
  }
  if (!isRecord(node)) {
    throw errorWithCode('VidoGrid 未返回任务对象', 'OBJECT_NOT_FOUND');
  }
  return node;
}

function collectValues(target, keys, output) {
  if (!isRecord(target)) return;
  for (const key of keys) {
    const value = target[key];
    if (typeof value === 'string' || typeof value === 'number') {
      output.push(String(value));
    }
  }
}

function collectTaskKinds(task) {
  const output = [];
  collectValues(task, KIND_KEYS, output);
  for (const key of LIST_KEYS) {
    const value = task[key];
    if (Array.isArray(value)) {
      value.forEach((item) => collectValues(item, KIND_KEYS, output));
    } else {
      collectValues(value, KIND_KEYS, output);
    }
  }
  return output;
}

function canonicalKind(value) {
  const text = value.toLowerCase();
  if (/video|movie|\.(mp4|webm|mov|m4v)\b/.test(text)) return 'video';
  if (/image|photo|picture|still|\.(png|jpe?g|webp|gif)\b/.test(text)) return 'image';
  if (/music|song|soundtrack|audio|\.(mp3|wav|m4a|flac|ogg)\b/.test(text)) return 'music-track';
  return null;
}

function assertKind(task, expected) {
  const kinds = collectTaskKinds(task).map(canonicalKind).filter(Boolean);
  if (kinds.length > 0 && !kinds.includes(expected)) {
    const actual = [...new Set(kinds)].join(', ');
    throw errorWithCode(`任务类型不匹配：地址为 ${expected}，上游任务为 ${actual}`, 'OBJECT_NOT_FOUND');
  }
}

function normalizeTask(task, id) {
  const existing = task.id ?? task.task_id ?? task.taskId;
  if (existing != null && String(existing) !== id) {
    throw errorWithCode('上游返回的任务 ID 与地址不一致', 'OBJECT_NOT_FOUND');
  }
  return { ...task, id: String(existing ?? id) };
}

async function fetchTask(ctx, id) {
  let result;
  try {
    result = await ctx.mcp.call('vidogrid_get_task', { task_id: id });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw errorWithCode(message || 'VidoGrid 调用失败', classifyMessage(message));
  }
  return unwrapTask(parsePayload(result));
}

export async function resolve(address, _options, ctx) {
  const { type, id } = parseAddress(address);
  const task = await fetchTask(ctx, id);
  assertKind(task, type);
  return { type, data: normalizeTask(task, id) };
}
