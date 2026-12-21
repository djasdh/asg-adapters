const HEXAGRAM_REF = /^hexagram=(\d{1,2})$/;
const READING_REF = /^reading=([6-9]{6})$/;

function invalidRef() {
  return Object.assign(new Error('未知地址'), { code: 'OBJECT_INVALID_REF' });
}

function errorText(response) {
  const text = response?.content?.find?.((item) => item.type === 'text')?.text;
  return typeof text === 'string' && text ? text : '上游未提供错误详情';
}

function parsePayload(response) {
  if (response?.isError) {
    throw new Error(`上游读取失败：${errorText(response)}`);
  }
  let data = response?.structuredContent;
  if (data === undefined) {
    const text = response?.content?.find?.((item) => item.type === 'text')?.text;
    if (typeof text !== 'string' || !text) throw new Error('上游响应为空');
    try {
      data = JSON.parse(text);
    } catch {
      throw new Error('上游响应不是有效 JSON');
    }
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('上游响应格式无效');
  }
  return data;
}

async function readPayload(tool, args, ctx) {
  const response = await ctx.mcp.call(tool, args);
  return parsePayload(response);
}

async function resolveHexagram(match, ctx) {
  const number = Number(match[1]);
  if (number < 1 || number > 64) throw invalidRef();
  const data = await readPayload('get_hexagram', { hexagram: number }, ctx);
  return { type: 'hexagram', data };
}

async function resolveReading(match, ctx) {
  const data = await readPayload('read_lines', { lines: match[1] }, ctx);
  return { type: 'reading', data };
}

export async function resolve(address, { signal, version }, ctx) {
  const hexagram = HEXAGRAM_REF.exec(address);
  if (hexagram) return resolveHexagram(hexagram, ctx);

  const reading = READING_REF.exec(address);
  if (reading) return resolveReading(reading, ctx);

  throw invalidRef();
}
