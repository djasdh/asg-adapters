const ADAPTER_ID = 'dronebundle-36979948';
const REF_PATTERN = /^(project|flight|chat)=([A-Za-z0-9][A-Za-z0-9_-]{0,127})$/;
const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;

function buildError(message, code, cause) {
  const error = new Error(message);
  if (code) error.code = code;
  if (cause) error.cause = cause;
  return error;
}

function textOf(result) {
  if (!Array.isArray(result?.content)) return '';
  const part = result.content.find(
    (item) => item?.type === 'text' && typeof item.text === 'string'
  );
  return part ? part.text.trim() : '';
}

function classifyFailure(message) {
  if (/401|403|unauthori[sz]ed|forbidden|oauth|sign.?in|authenticat/i.test(message)) {
    return 'OBJECT_AUTH_REQUIRED';
  }
  if (/404|not.?found|does not exist|no such/i.test(message)) {
    return 'OBJECT_NOT_FOUND';
  }
  return 'OBJECT_UPSTREAM_ERROR';
}

function decodeResult(result) {
  if (!result || typeof result !== 'object') {
    throw buildError('上游未返回有效结果', 'OBJECT_UPSTREAM_ERROR');
  }
  if (result.isError) {
    const message = textOf(result) || '上游读取失败';
    throw buildError(message, classifyFailure(message));
  }
  if (result.structuredContent && typeof result.structuredContent === 'object') {
    return result.structuredContent;
  }
  const text = textOf(result);
  if (!text) {
    throw buildError('上游返回了空内容', 'OBJECT_UPSTREAM_ERROR');
  }
  try {
    return JSON.parse(text);
  } catch (cause) {
    throw buildError('上游返回了无法解析的内容', 'OBJECT_UPSTREAM_ERROR', cause);
  }
}

async function callTool(ctx, name, args) {
  let result;
  try {
    result = await ctx.mcp.call(name, args);
  } catch (cause) {
    const message = cause?.message || '上游调用失败';
    throw buildError(message, classifyFailure(message), cause);
  }
  return decodeResult(result);
}

function parseAddress(address) {
  const match = REF_PATTERN.exec(String(address));
  if (!match) {
    throw buildError('未知地址，应为 project、flight 或 chat 后接合法 ID', 'OBJECT_INVALID_REF');
  }
  const type = match[1];
  const raw = match[2];
  if (!raw || !ID_PATTERN.test(raw)) {
    throw buildError('地址中的 ID 不合法', 'OBJECT_INVALID_REF');
  }
  const id = /^\d{1,15}$/.test(raw) ? Number(raw) : raw;
  return { type, raw, id };
}

function asObject(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw buildError(`${label}响应不是对象`, 'OBJECT_UPSTREAM_ERROR');
  }
  return value;
}

function extractProjectId(data) {
  const core = data.flight && typeof data.flight === 'object' ? data.flight : data;
  const candidates = [
    core.projectId,
    core.project_id,
    core.project?.id,
    core.project?.projectId,
    core.project?._id
  ];
  const found = candidates.find(
    (value) => typeof value === 'string' || typeof value === 'number'
  );
  if (found === undefined || found === null) return null;
  const raw = String(found);
  return ID_PATTERN.test(raw) ? raw : null;
}

function projectLink(projectId, text = '所属项目') {
  return {
    project: {
      ref: `${ADAPTER_ID}@project=${projectId}`,
      text
    }
  };
}

async function resolveProject(address, ctx) {
  const data = asObject(
    await callTool(ctx, 'dronebundle_get_project', { id: address.id }),
    '项目'
  );
  return { type: 'project', data };
}

async function resolveFlight(address, ctx) {
  const data = asObject(
    await callTool(ctx, 'dronebundle_get_flight', { id: address.id }),
    '飞行'
  );
  const result = { type: 'flight', data };
  const projectId = extractProjectId(data);
  if (projectId) result.links = projectLink(projectId);
  return result;
}

async function resolveChat(address, ctx) {
  const raw = await callTool(ctx, 'dronebundle_get_project_discussion', {
    projectId: address.id
  });
  const data = Array.isArray(raw) ? { messages: raw } : asObject(raw, '项目讨论');
  if (data.messages !== undefined && !Array.isArray(data.messages)) {
    throw buildError('项目讨论中的 messages 不是数组', 'OBJECT_UPSTREAM_ERROR');
  }
  return {
    type: 'chat',
    data,
    links: projectLink(address.raw, '讨论所属项目')
  };
}

export async function resolve(address, _options, ctx) {
  const parsed = parseAddress(address);
  if (parsed.type === 'project') return resolveProject(parsed, ctx);
  if (parsed.type === 'flight') return resolveFlight(parsed, ctx);
  return resolveChat(parsed, ctx);
}
