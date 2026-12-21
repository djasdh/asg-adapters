const AUTH_RE = /auth|unauthor|forbidden|credential|api[-_ ]?key|401|403/i;

const SPEC = Object.freeze({
  video: {
    source: 'cloudinary_video_f9afd3c8_get_video',
    param: 'public_id',
    pattern: /^[A-Za-z0-9][A-Za-z0-9._/-]*$/,
  },
  image: {
    source: 'cloudinary_video_f9afd3c8_get_image',
    param: 'public_id',
    pattern: /^[A-Za-z0-9][A-Za-z0-9._/-]*$/,
  },
  transcript: {
    source: 'cloudinary_video_f9afd3c8_get_transcript',
    param: 'id',
    pattern: /^[A-Za-z0-9][A-Za-z0-9._:-]*$/,
  },
});

function fail(message, code) {
  return Object.assign(new Error(message), { code });
}

function textOf(result) {
  const parts = Array.isArray(result?.content) ? result.content : [];
  return parts
    .filter(part => typeof part?.text === 'string')
    .map(part => part.text)
    .join(' ')
    .trim();
}

function assertObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw fail('上游返回的数据不是对象', 'OBJECT_INVALID_RESPONSE');
  }
  return value;
}

function parsePayload(result) {
  if (result?.isError) {
    const message = textOf(result) || '上游工具返回错误';
    const code = AUTH_RE.test(message) ? 'OBJECT_AUTH_REQUIRED' : 'OBJECT_UPSTREAM_ERROR';
    throw fail(message, code);
  }

  if (result?.structuredContent != null) {
    return assertObject(result.structuredContent);
  }

  const text = textOf(result);
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw fail('上游未返回可解析的 JSON 数据', 'OBJECT_INVALID_RESPONSE');
  }
  return assertObject(data);
}

function validId(spec, id) {
  if (!spec.pattern.test(id)) return false;
  if (id.includes('//')) return false;
  if (id.split('/').includes('..')) return false;
  return id.trim() === id;
}

export async function resolve(address, _options, ctx) {
  const match = /^(video|image|transcript)=(.+)$/.exec(address);
  if (!match) throw fail('未知对象地址', 'OBJECT_INVALID_REF');

  const type = match[1];
  const id = match[2];
  const spec = SPEC[type];
  if (!spec || !validId(spec, id)) {
    throw fail('对象地址格式无效', 'OBJECT_INVALID_REF');
  }

  let result;
  try {
    result = await ctx.mcp.call(spec.source, { [spec.param]: id });
  } catch (err) {
    if (err?.code === 'OBJECT_AUTH_REQUIRED') throw err;
    throw fail(`调用上游失败: ${err?.message ?? '未知错误'}`, 'OBJECT_UPSTREAM_ERROR');
  }

  return { type, data: parsePayload(result) };
}
