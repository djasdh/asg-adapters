const OBJECTS = new Map([
  ['news=sample', { type: 'news', tool: 'get_sample_brief' }],
  ['feed=market', { type: 'feed', tool: 'get_teaser' }],
]);

function invalidRef() {
  return Object.assign(new Error('未知地址；仅支持 news=sample 与 feed=market'), {
    code: 'OBJECT_INVALID_REF',
  });
}

function readText(result) {
  if (!result || !Array.isArray(result.content)) return undefined;
  const parts = [];
  for (const part of result.content) {
    if (part && part.type === 'text' && typeof part.text === 'string') {
      parts.push(part.text);
    }
  }
  return parts.length > 0 ? parts.join('\n') : undefined;
}

function toObject(value, fallbackText) {
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) return value;
  if (typeof value === 'string') return { text: value };
  if (value !== undefined && value !== null) return { text: JSON.stringify(value) };
  if (typeof fallbackText === 'string' && fallbackText.trim() !== '') {
    return { text: fallbackText };
  }
  throw new Error('上游返回空内容');
}

function errorDetail(result) {
  const detail = readText(result);
  return detail ? `上游读取失败：${detail.slice(0, 200)}` : '上游读取失败';
}

function decodeResult(result) {
  if (!result || result.isError) throw new Error(errorDetail(result));
  const text = readText(result);
  if (result.structuredContent !== undefined) {
    return toObject(result.structuredContent, text);
  }
  if (typeof text !== 'string' || text.trim() === '') {
    throw new Error('上游未返回内容');
  }
  try {
    return toObject(JSON.parse(text), text);
  } catch (error) {
    if (error instanceof SyntaxError) return { text };
    throw error;
  }
}

export async function resolve(address, _options, ctx) {
  const target = OBJECTS.get(address);
  if (!target) throw invalidRef();
  const result = await ctx.mcp.call(target.tool, {});
  const data = decodeResult(result);
  return { type: target.type, data };
}
