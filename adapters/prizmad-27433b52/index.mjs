const AVATAR_SOURCE = 'prizmad_27433b52_list_avatars';
const VIDEO_SOURCE = 'prizmad_27433b52_get_video_status';

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function firstText(result) {
  if (!result || !Array.isArray(result.content)) return '';
  const part = result.content.find(
    (item) => item && item.type === 'text' && typeof item.text === 'string'
  );
  return part ? part.text : '';
}

function upstreamFailure(result, label) {
  const text = firstText(result);
  if (/not found|does not exist|unknown video|404/i.test(text)) {
    return fail('OBJECT_NOT_FOUND', `${label}不存在`);
  }
  if (
    /unauthoriz|not authoriz|401|api[\s_-]?key|bearer|oauth|sign[\s_-]?in|log[\s_-]?in/i.test(
      text
    )
  ) {
    return fail('OBJECT_AUTH_REQUIRED', `${label}需要有效的 Prizmad 凭据`);
  }
  const detail = text ? `：${text.slice(0, 180)}` : '';
  return fail('UPSTREAM_ERROR', `${label}读取失败${detail}`);
}

function parsePayload(result, label) {
  if (!result) throw fail('UPSTREAM_ERROR', `${label}无响应`);
  if (result.isError) throw upstreamFailure(result, label);
  if (result.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }
  const text = firstText(result);
  if (!text) throw fail('UPSTREAM_ERROR', `${label}响应为空`);
  try {
    return JSON.parse(text);
  } catch {
    throw fail('UPSTREAM_ERROR', `${label}响应不是有效 JSON`);
  }
}

function findArray(value, depth = 2) {
  if (Array.isArray(value)) return value;
  if (!value || typeof value !== 'object' || depth < 1) return null;
  for (const key of ['avatars', 'items', 'results', 'data', 'result']) {
    if (!Object.prototype.hasOwnProperty.call(value, key)) continue;
    const found = findArray(value[key], depth - 1);
    if (found) return found;
  }
  return null;
}

async function resolveAvatar(indexText, ctx) {
  const index = Number(indexText);
  if (!Number.isSafeInteger(index) || index < 0) {
    throw fail('OBJECT_INVALID_REF', '头像索引必须是非负整数');
  }
  const response = await ctx.mcp.call(AVATAR_SOURCE, {});
  const list = findArray(parsePayload(response, '头像列表'));
  if (!list) throw fail('UPSTREAM_ERROR', '头像列表响应中没有数组');
  const item = list[index];
  if (item === undefined) {
    throw fail('OBJECT_NOT_FOUND', `头像索引 ${index} 不存在`);
  }
  if (!item || typeof item !== 'object' || Array.isArray(item)) {
    throw fail('UPSTREAM_ERROR', '头像记录格式异常');
  }
  return { type: 'avatar', data: item };
}

async function resolveVideo(videoId, ctx) {
  const response = await ctx.mcp.call(VIDEO_SOURCE, { videoId });
  const payload = parsePayload(response, '视频');
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw fail('UPSTREAM_ERROR', '视频响应格式异常');
  }
  const data = { ...payload };
  delete data.videoUrl;
  delete data.thumbnailUrl;
  return { type: 'video', data };
}

export async function resolve(address, options, ctx) {
  const avatar = /^avatar=(\d+)$/.exec(address);
  if (avatar) return resolveAvatar(avatar[1], ctx);

  const video = /^video=([A-Za-z0-9._:-]+)$/.exec(address);
  if (video) return resolveVideo(video[1], ctx);

  throw fail('OBJECT_INVALID_REF', '无法识别的地址');
}
