const OBJECTS = {
  project: {
    source: 'orangescrum_get_project',
    field: 'project',
    param: 'project_id',
  },
  release: {
    source: 'orangescrum_get_release',
    field: 'release',
    param: 'release_id',
  },
  task: {
    source: 'orangescrum_get_task',
    field: 'task',
    param: 'task_id',
  },
  user: {
    source: 'orangescrum_get_user',
    field: 'user',
    param: 'user_id',
  },
};

function failure(code, message, cause) {
  const error = new Error(message);
  error.code = code;
  if (cause) error.cause = cause;
  return error;
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function toId(raw) {
  if (/^\d+$/.test(raw)) {
    const value = Number(raw);
    if (Number.isSafeInteger(value)) return value;
  }
  return raw;
}

function classify(error) {
  const status = error?.status ?? error?.statusCode ?? error?.response?.status;
  const message = String(error?.message ?? '');
  const authPattern =
    /unauthori[sz]ed|forbidden|authentication|oauth|access token|invalid token|expired token/i;
  if (status === 401 || status === 403 || authPattern.test(message)) {
    return failure('OBJECT_AUTH_REQUIRED', 'Orangescrum 需要有效的 OAuth 访问令牌', error);
  }
  if (status === 404 || /\b404\b|not\s*found|does not exist|no such/i.test(message)) {
    return failure('OBJECT_NOT_FOUND', 'Orangescrum 中未找到该对象', error);
  }
  return failure('OBJECT_UPSTREAM_ERROR', '读取 Orangescrum 失败', error);
}

function textOf(result) {
  const blocks = Array.isArray(result?.content) ? result.content : [];
  return blocks
    .filter((block) => block?.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('\n')
    .trim();
}

function parseResult(result) {
  if (result?.isError) {
    throw failure('OBJECT_UPSTREAM_ERROR', textOf(result) || 'Orangescrum 工具返回错误');
  }
  if (result && result.structuredContent !== undefined) {
    return result.structuredContent;
  }
  const text = textOf(result);
  if (!text) {
    throw failure('OBJECT_NOT_FOUND', 'Orangescrum 未返回对象内容');
  }
  try {
    return JSON.parse(text);
  } catch (error) {
    throw failure('OBJECT_UPSTREAM_ERROR', 'Orangescrum 返回内容不是 JSON', error);
  }
}

function unwrap(value, field) {
  if (!isRecord(value)) return value;
  for (const key of [field, 'data', 'result']) {
    if (isRecord(value[key])) return unwrap(value[key], field);
  }
  return value;
}

function checkedObject(raw, field) {
  const data = unwrap(raw, field);
  if (isRecord(data) && data.error) {
    throw failure('OBJECT_UPSTREAM_ERROR', String(data.error));
  }
  if (!isRecord(data) || Object.keys(data).length === 0) {
    throw failure('OBJECT_NOT_FOUND', 'Orangescrum 未返回有效对象');
  }
  return data;
}

export async function resolve(address, _options, ctx) {
  const match = /^([a-z]+)=([A-Za-z0-9_-]+)$/.exec(String(address));
  const kind = match?.[1];
  const spec = kind ? OBJECTS[kind] : undefined;
  if (!spec) {
    throw failure('OBJECT_INVALID_REF', '无法识别的 Orangescrum 对象地址');
  }

  try {
    const result = await ctx.mcp.call(spec.source, {
      [spec.param]: toId(match[2]),
    });
    const data = checkedObject(parseResult(result), spec.field);
    return { type: kind, data };
  } catch (error) {
    if (error?.code === 'OBJECT_NOT_FOUND' || error?.code === 'OBJECT_INVALID_REF') {
      throw error;
    }
    throw classify(error);
  }
}
