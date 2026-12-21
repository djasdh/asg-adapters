const ADAPTER_ID = 'entityreach-corporate-group-intellig-7d50e376';

const TARGETS = Object.freeze({
  'product:entityreach': {
    type: 'product',
    tool: 'entityreach_product',
  },
  'group:alphabet-sample': {
    type: 'group',
    tool: 'entityreach_group_sample',
  },
  'resources:public': {
    type: 'resources',
    tool: 'entityreach_public_resources',
  },
});

function invalidRef() {
  return Object.assign(new Error('未知的 EntityReach 对象地址'), { code: 'OBJECT_INVALID_REF' });
}

function notFound() {
  return Object.assign(new Error('未找到该 EntityReach 对象'), { code: 'OBJECT_NOT_FOUND' });
}

function validateObject(data) {
  if (data === null || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('上游返回的数据不是对象');
  }
  return data;
}

function parseResult(result) {
  if (!result || result.isError) {
    throw new Error('上游工具读取失败');
  }
  if (result.structuredContent != null) {
    return validateObject(result.structuredContent);
  }
  const textItem = Array.isArray(result.content)
    ? result.content.find((item) => item && item.type === 'text')
    : undefined;
  if (!textItem || typeof textItem.text !== 'string') {
    throw new Error('上游未返回可解析的文本内容');
  }
  let data;
  try {
    data = JSON.parse(textItem.text);
  } catch {
    throw new Error('上游返回的文本不是有效 JSON');
  }
  return validateObject(data);
}

async function fetchObject(target, ctx) {
  let result;
  try {
    result = await ctx.mcp.call(target.tool, {});
  } catch (error) {
    throw new Error('调用 EntityReach 公开端点失败：' + (error?.message ?? '未知错误'));
  }
  return { type: target.type, data: parseResult(result) };
}

export async function resolve(address, { signal, version }, ctx) {
  const match = /^(product|group|resources)=([a-z0-9][a-z0-9-]*)$/.exec(address);
  if (!match) {
    throw invalidRef();
  }
  const target = TARGETS[`${match[1]}:${match[2]}`];
  if (!target) {
    throw notFound();
  }
  if (!ctx?.mcp?.call) {
    throw new Error('MCP 调用能力不可用');
  }
  return fetchObject(target, ctx);
}
