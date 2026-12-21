const TOOL_NAME = 'intelliform_generate_carbon_passport';

function invalidRef(message = '无效的碳足迹地址：需要 carbon=<URL 编码的 JSON 参数>') {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function isPlainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function parseEncodedJson(encoded) {
  let text;
  try {
    text = decodeURIComponent(encoded);
  } catch {
    throw invalidRef('碳足迹地址不是合法的 URL 编码');
  }
  try {
    return JSON.parse(text);
  } catch {
    throw invalidRef('碳足迹地址中的参数不是合法 JSON');
  }
}

function validateEntry(name, amount) {
  if (!name.trim()) throw invalidRef('配方原料名称不能为空');
  if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0) {
    throw invalidRef(`原料 ${name} 的用量必须是正数`);
  }
}

function validateBlend(blend) {
  if (!isPlainObject(blend)) throw invalidRef('blend 必须是原料名称到用量的对象');
  const entries = Object.entries(blend);
  if (entries.length === 0) throw invalidRef('blend 不能为空');
  for (const [name, amount] of entries) validateEntry(name, amount);
}

function decodeAddress(address) {
  const match = /^carbon=(.+)$/.exec(address);
  if (!match) throw invalidRef();
  const args = parseEncodedJson(match[1]);
  if (!isPlainObject(args) || !isPlainObject(args.blend)) throw invalidRef();
  if (args.vertical !== undefined && typeof args.vertical !== 'string') {
    throw invalidRef('vertical 必须是字符串');
  }
  validateBlend(args.blend);
  return args;
}

function upstreamError(result) {
  const text = result.content?.find?.((item) => item.type === 'text')?.text;
  const message = String(text || '上游工具返回错误').slice(0, 300);
  const limited = /limit|rate|429|hour/i.test(message);
  return Object.assign(new Error(`读取失败：${message}`), {
    code: limited ? 'OBJECT_RATE_LIMITED' : 'UPSTREAM_ERROR',
  });
}

function extractData(result) {
  let data = result.structuredContent;
  if (data === undefined || data === null) {
    const text = result.content?.find?.((item) => item.type === 'text')?.text ?? '';
    try {
      data = JSON.parse(text);
    } catch {
      throw Object.assign(new Error('上游返回内容无法解析为碳足迹结果'), {
        code: 'UPSTREAM_INVALID_RESPONSE',
      });
    }
  }
  if (!isPlainObject(data) || data.truncated === true) {
    throw Object.assign(new Error('上游未返回完整的碳足迹结果对象'), {
      code: 'UPSTREAM_INVALID_RESPONSE',
    });
  }
  return data;
}

export async function resolve(address, { signal, version }, ctx) {
  const args = decodeAddress(address);
  let result;
  try {
    result = await ctx.mcp.call(TOOL_NAME, args);
  } catch (error) {
    throw Object.assign(new Error(`上游 MCP 不可达：${String(error?.message || error)}`), {
      code: 'UPSTREAM_UNAVAILABLE',
    });
  }
  if (result.isError) throw upstreamError(result);
  const data = extractData(result);
  return { type: 'carbon', data };
}
