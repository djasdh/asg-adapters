const VIDEO_ADDRESS = /^video=([A-Za-z0-9][A-Za-z0-9._:-]{0,127})$/;
const PROJECT_ADDRESS = /^project=current$/;

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function contentText(response) {
  if (!response || !Array.isArray(response.content)) return '';
  return response.content
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n');
}

function classifyUpstreamError(text) {
  if (/oauth|unauthor|forbidden|scope|token|login|auth/i.test(text)) {
    return fail('上游要求项目 OAuth 授权或读取权限不足', 'OBJECT_AUTH_REQUIRED');
  }
  if (/not.?found|404|no such|unknown/i.test(text)) {
    return fail('上游未找到请求的对象', 'OBJECT_NOT_FOUND');
  }
  return fail(`上游读取失败${text ? `：${text.slice(0, 200)}` : ''}`);
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    throw fail('上游返回的数据不是有效 JSON');
  }
}

function readPayload(response) {
  if (!response) throw fail('上游无响应');
  if (response.isError) throw classifyUpstreamError(contentText(response));
  if (response.structuredContent != null) return response.structuredContent;
  const text = contentText(response).trim();
  if (!text) throw fail('上游未返回可解析的数据');
  return parseJson(text);
}

function unwrap(payload, key) {
  if (!isRecord(payload)) return payload;
  const inner = payload[key];
  return isRecord(inner) ? inner : payload;
}

function normalizeVideo(payload, requestedId) {
  const video = unwrap(payload, 'video');
  if (!isRecord(video)) throw fail('视频响应不是对象');
  const got = video.id ?? video.video_id;
  if (typeof got !== 'string' && typeof got !== 'number') {
    throw fail('视频响应缺少 id');
  }
  if (String(got) !== requestedId) {
    throw fail('上游返回的视频 ID 与请求不一致');
  }
  return video;
}

function normalizeProject(payload) {
  const project = unwrap(payload, 'project');
  if (!isRecord(project)) throw fail('项目响应不是对象');
  const got = project.id ?? project.project_id;
  if (typeof got !== 'string' && typeof got !== 'number') {
    throw fail('项目响应缺少 id');
  }
  return project;
}

export async function resolve(address, _options, ctx) {
  const videoMatch = VIDEO_ADDRESS.exec(address);
  if (videoMatch) {
    const id = videoMatch[1];
    const response = await ctx.mcp.call('vgenv_video', { id });
    return {
      type: 'video',
      data: normalizeVideo(readPayload(response), id)
    };
  }

  if (PROJECT_ADDRESS.test(address)) {
    const response = await ctx.mcp.call('vgenv_project', {});
    return {
      type: 'project',
      data: normalizeProject(readPayload(response))
    };
  }

  throw fail('未知地址；支持 video=<id> 或 project=current', 'OBJECT_INVALID_REF');
}
