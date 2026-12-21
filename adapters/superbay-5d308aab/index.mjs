function invalidRef() {
  return Object.assign(new Error('地址格式无效'), { code: 'OBJECT_INVALID_REF' });
}

function notFound() {
  return Object.assign(new Error('Superbay 中未找到对应对象'), { code: 'OBJECT_NOT_FOUND' });
}

function parseAddress(address) {
  if (address === 'answer=me') return { type: 'answer' };
  const match = /^(chat|group)=([1-9]\d*)$/.exec(String(address));
  if (!match) throw invalidRef();
  return { type: match[1], position: Number(match[2]) };
}

function errorText(result) {
  const parts = [];
  if (Array.isArray(result?.content)) {
    for (const part of result.content) {
      if (typeof part?.text === 'string') parts.push(part.text);
    }
  }
  if (typeof result?.message === 'string') parts.push(result.message);
  return parts.join(' ').trim() || '上游工具返回错误';
}

function toolError(result) {
  const text = errorText(result);
  const lower = text.toLowerCase();
  let code = 'OBJECT_FETCH_FAILED';
  if (/(sign.?in|signed.?in|unauth|auth|connect|login|log in)/.test(lower)) {
    code = 'OBJECT_AUTH_REQUIRED';
  } else if (/(not found|no such|does not exist|404)/.test(lower)) {
    code = 'OBJECT_NOT_FOUND';
  }
  return Object.assign(new Error(`读取 Superbay 失败：${text}`), { code });
}

function parseBody(result) {
  if (result?.structuredContent !== undefined) return result.structuredContent;
  let text;
  if (Array.isArray(result?.content)) {
    for (const part of result.content) {
      if (typeof part?.text === 'string') {
        text = part.text;
        break;
      }
    }
  }
  if (text === undefined) {
    throw Object.assign(new Error('上游未返回可解析内容'), { code: 'OBJECT_FETCH_FAILED' });
  }
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

async function callRead(tool, ctx) {
  const result = await ctx.mcp.call(tool, {});
  if (result?.isError) throw toolError(result);
  return parseBody(result);
}

function findArray(value, depth = 0) {
  if (Array.isArray(value)) return value;
  if (depth >= 2 || value === null || typeof value !== 'object') return null;
  for (const key of Object.keys(value)) {
    const found = findArray(value[key], depth + 1);
    if (found) return found;
  }
  return null;
}

function answerData(value) {
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) return value;
  return { value };
}

export async function resolve(address, _options, ctx) {
  const target = parseAddress(address);
  if (target.type === 'answer') {
    const value = await callRead('me', ctx);
    return { type: 'answer', data: answerData(value) };
  }
  const tool = target.type === 'chat' ? 'my_messages' : 'my_groups';
  const payload = await callRead(tool, ctx);
  const items = findArray(payload);
  if (!items) {
    throw Object.assign(new Error('上游未返回列表'), { code: 'OBJECT_FETCH_FAILED' });
  }
  const item = items[target.position - 1];
  if (item === undefined || item === null) throw notFound();
  return { type: target.type, data: item };
}
