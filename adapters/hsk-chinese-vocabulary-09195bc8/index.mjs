const ADDRESS_PATTERN = /^order=(.+)$/;
const CONTROL_CHARACTER_PATTERN = /[\u0000-\u001f\u007f]/;

function invalidRef() {
  return Object.assign(new Error('未知地址，应为 order=<汉字或词语>'), {
    code: 'OBJECT_INVALID_REF',
  });
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isValidWord(word) {
  return Boolean(word) && !CONTROL_CHARACTER_PATTERN.test(word);
}

function firstTextContent(result) {
  if (!Array.isArray(result?.content)) return undefined;
  const item = result.content.find(
    (part) => part?.type === 'text' && typeof part.text === 'string',
  );
  return item?.text;
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('上游返回的笔顺内容不是 JSON');
  }
}

function decodeResult(result) {
  if (result?.isError) {
    throw new Error('上游笔顺工具读取失败');
  }
  if (isPlainObject(result?.structuredContent)) {
    return result.structuredContent;
  }
  const text = firstTextContent(result);
  if (!text) {
    throw new Error('上游未返回笔顺数据');
  }
  const parsed = parseJson(text);
  if (!isPlainObject(parsed)) {
    throw new Error('上游笔顺数据格式异常');
  }
  return parsed;
}

export async function resolve(address, { signal, version }, ctx) {
  const match = ADDRESS_PATTERN.exec(address);
  if (!match) throw invalidRef();

  const word = match[1].trim();
  if (!isValidWord(word)) throw invalidRef();

  const result = await ctx.mcp.call('hsk_how_to_write', { word });
  const data = decodeResult(result);
  return { type: 'order', data };
}
