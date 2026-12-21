const TOOLS = Object.freeze({
  contact: Object.freeze({ tool: 'get_contact', arg: 'id', key: 'contact' }),
  task: Object.freeze({ tool: 'get_task', arg: 'id', key: 'task' }),
  workspace: Object.freeze({ tool: 'get_workspace', arg: null, key: 'workspace' })
});

const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/;

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  throw error;
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function single(value) {
  if (!Array.isArray(value)) return value;
  if (value.length !== 1) {
    fail('OBJECT_NOT_FOUND', '上游返回了多条或零条记录，无法确定唯一对象');
  }
  return value[0];
}

function textOf(result) {
  if (!Array.isArray(result?.content)) return '';
  return result.content
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
}

function throwToolError(message) {
  const text = message || '上游工具返回错误';
  if (/401|403|unauthori[sz]ed|forbidden|permission|credential|token|scope|sign[ -]?in/i.test(text)) {
    fail('OBJECT_AUTH_REQUIRED', `AYBIZA 授权不足或凭据无效：${text}`);
  }
  if (/404|not[\s_-]*found|no such|does not exist/i.test(text)) {
    fail('OBJECT_NOT_FOUND', `AYBIZA 中未找到对象：${text}`);
  }
  fail('OBJECT_UPSTREAM_ERROR', `AYBIZA 读取失败：${text}`);
}

function payloadOf(result) {
  const text = textOf(result);
  if (result?.isError) throwToolError(text);
  if (result?.structuredContent !== undefined && result?.structuredContent !== null) {
    return result.structuredContent;
  }
  if (!text) fail('OBJECT_UPSTREAM_ERROR', '上游没有返回可解析的内容');
  try {
    return JSON.parse(text);
  } catch {
    fail('OBJECT_UPSTREAM_ERROR', '上游响应不是结构化 JSON，无法确认对象内容');
  }
}

function containerOf(record) {
  for (const key of ['data', 'result', 'record', 'item']) {
    if (isObject(record[key])) return record[key];
  }
  return null;
}

function directRecord(record, wantedId) {
  if (wantedId) {
    if (record.id === undefined || record.id === null) return null;
    if (String(record.id) !== wantedId) {
      fail('OBJECT_NOT_FOUND', '上游返回的对象 ID 与请求不一致');
    }
    return record;
  }
  return ['id', 'name', 'slug'].some((key) => record[key] !== undefined) ? record : null;
}

function extractRecord(payload, key, wantedId) {
  let current = single(payload);
  for (let depth = 0; depth < 4 && current; depth += 1) {
    if (!isObject(current)) return null;
    if (isObject(current[key])) return current[key];
    const nested = containerOf(current);
    if (nested) {
      current = nested;
      continue;
    }
    return directRecord(current, wantedId);
  }
  return null;
}

async function readObject(type, value, ctx) {
  const definition = TOOLS[type];
  const args = definition.arg ? { [definition.arg]: value } : {};
  let result;
  try {
    result = await ctx.mcp.call(definition.tool, args);
  } catch (error) {
    if (String(error?.code || '').startsWith('OBJECT_')) throw error;
    const name = error?.name === 'AbortError' ? 'OBJECT_ABORTED' : 'OBJECT_UPSTREAM_UNAVAILABLE';
    fail(name, `无法调用 AYBIZA 上游：${error?.message || '未知错误'}`);
  }
  const wantedId = definition.arg ? value : null;
  const data = extractRecord(payloadOf(result), definition.key, wantedId);
  if (!isObject(data)) fail('OBJECT_NOT_FOUND', `未找到 ${type}：${value}`);
  if (wantedId && data.id !== undefined && data.id !== null && String(data.id) !== wantedId) {
    fail('OBJECT_NOT_FOUND', '上游返回的对象 ID 与请求不一致');
  }
  return { type, data };
}

export async function resolve(address, _options, ctx) {
  if (typeof address !== 'string') fail('OBJECT_INVALID_REF', '地址必须是字符串');
  const separator = address.indexOf('=');
  if (separator < 1) fail('OBJECT_INVALID_REF', '地址格式应为 <type>=<value>');
  const type = address.slice(0, separator);
  const value = address.slice(separator + 1);
  if (!Object.hasOwn(TOOLS, type)) fail('OBJECT_INVALID_REF', `未知对象类型：${type}`);
  if (!ID_PATTERN.test(value)) fail('OBJECT_INVALID_REF', `无效的对象标识：${value}`);
  if (type === 'workspace' && value !== 'current') {
    fail('OBJECT_INVALID_REF', '当前适配器只支持 workspace=current');
  }
  return readObject(type, value, ctx);
}
