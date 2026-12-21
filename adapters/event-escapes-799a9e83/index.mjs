const SOURCE = 'event_escapes_get_event_details';

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function fail(code, message, cause) {
  const error = new Error(message);
  error.code = code;
  if (cause) error.cause = cause;
  return error;
}

function abortError() {
  const error = new Error('读取已取消');
  error.name = 'AbortError';
  return error;
}

function parseRef(address) {
  if (typeof address !== 'string') {
    throw fail('OBJECT_INVALID_REF', '活动地址必须是字符串');
  }

  const match = /^event=([^&=?#\s]+)$/.exec(address);
  if (!match) {
    throw fail('OBJECT_INVALID_REF', '活动地址应为 event=<idOrSlug>');
  }

  const idOrSlug = match[1];
  const valid =
    idOrSlug.length <= 200 &&
    (UUID_PATTERN.test(idOrSlug) || SLUG_PATTERN.test(idOrSlug));

  if (!valid) {
    throw fail('OBJECT_INVALID_REF', '活动 ID 或 slug 格式无效');
  }

  return idOrSlug;
}

function responseText(response) {
  if (!Array.isArray(response?.content)) return '';

  return response.content
    .filter(
      (item) =>
        item &&
        item.type === 'text' &&
        typeof item.text === 'string',
    )
    .map((item) => item.text)
    .join('\n')
    .trim();
}

function toolFailure(text) {
  if (/not[ _-]?found|\b404\b|no (?:matching )?event/i.test(text)) {
    return fail('OBJECT_NOT_FOUND', '未找到该活动');
  }

  if (
    /unauthori[sz]ed|forbidden|\b401\b|\b403\b|authentication required|invalid (?:api )?key/i.test(
      text,
    )
  ) {
    return fail('OBJECT_AUTH_REQUIRED', '上游要求认证');
  }

  const detail = text ? `：${text.slice(0, 300)}` : '';
  return fail('UPSTREAM_ERROR', `读取活动失败${detail}`);
}

function decodeResponse(response) {
  const text = responseText(response);

  if (response?.isError) throw toolFailure(text);

  let data = response?.structuredContent;

  if (data == null) {
    if (!text) {
      throw fail('UPSTREAM_INVALID_RESPONSE', '上游未返回活动数据');
    }

    try {
      data = JSON.parse(text);
    } catch (cause) {
      throw fail(
        'UPSTREAM_INVALID_RESPONSE',
        '上游返回的不是 JSON 活动数据',
        cause,
      );
    }
  }

  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw fail('UPSTREAM_INVALID_RESPONSE', '上游活动数据不是对象');
  }

  if (
    data.event &&
    typeof data.event === 'object' &&
    !Array.isArray(data.event)
  ) {
    data = data.event;
  }

  return data;
}

function isEventRecord(data) {
  if (Object.keys(data).length === 0) return false;

  return ['event_id', 'id', 'title', 'name', 'slug'].some(
    (key) => typeof data[key] === 'string' && data[key].length > 0,
  );
}

export async function resolve(address, { signal }, ctx) {
  const idOrSlug = parseRef(address);

  if (signal?.aborted) throw abortError();

  let response;

  try {
    response = await ctx.mcp.call(SOURCE, { idOrSlug });
  } catch (cause) {
    if (cause?.name === 'AbortError') throw cause;
    throw fail(
      'UPSTREAM_ERROR',
      `调用上游失败：${cause?.message || '未知错误'}`,
      cause,
    );
  }

  if (signal?.aborted) throw abortError();

  const data = decodeResponse(response);

  if (!isEventRecord(data)) {
    throw fail('UPSTREAM_INVALID_RESPONSE', '上游响应中没有可识别的活动数据');
  }

  return { type: 'event', data };
}
