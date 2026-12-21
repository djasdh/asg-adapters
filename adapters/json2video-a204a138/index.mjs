const ADAPTER_ID = 'json2video-a204a138';
const AUTH_PATTERN = /(auth|api[\s_-]?key|unauthor|forbidden|credential|token|401)/i;
const LIST_KEYS = ['items', 'data', 'list', 'results', 'templates', 'renders', 'movies'];

const ROUTES = {
  'account=current': {
    type: 'account',
    tool: 'get_account',
    args: {},
    kind: 'single'
  },
  'templates=featured': {
    type: 'template',
    tool: 'list_featured_templates',
    args: {},
    kind: 'list',
    scope: 'featured'
  },
  'templates=mine': {
    type: 'template',
    tool: 'list_templates',
    args: {},
    kind: 'list',
    scope: 'mine'
  },
  'renders=recent': {
    type: 'video',
    tool: 'list_recent_renders',
    args: {},
    kind: 'list',
    scope: 'recent'
  }
};

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  throw error;
}

function errorCode(message) {
  return AUTH_PATTERN.test(message) ? 'OBJECT_AUTH_REQUIRED' : 'OBJECT_UPSTREAM_ERROR';
}

function textOf(result) {
  if (!result || !Array.isArray(result.content)) return '上游未提供错误文本';
  const text = result.content
    .filter((part) => part && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n');
  return text || '上游未提供错误文本';
}

function payloadOf(result) {
  if (result.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }
  const text = textOf(result);
  try {
    return JSON.parse(text);
  } catch {
    fail('上游返回内容不是有效 JSON', 'OBJECT_UPSTREAM_ERROR');
  }
}

async function callRead(tool, args, ctx) {
  let result;
  try {
    result = await ctx.mcp.call(tool, args);
  } catch (error) {
    const message = String(error && error.message ? error.message : error);
    fail(`上游 ${tool} 调用失败：${message}`, errorCode(message));
  }
  if (result && result.isError) {
    const message = textOf(result);
    fail(`上游 ${tool} 读取失败：${message}`, errorCode(message));
  }
  return payloadOf(result);
}

function pickItems(payload) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') {
    fail('上游列表响应不是对象或数组', 'OBJECT_UPSTREAM_ERROR');
  }
  for (const key of LIST_KEYS) {
    if (Array.isArray(payload[key])) return payload[key];
  }
  fail('上游列表响应缺少可识别数组字段', 'OBJECT_UPSTREAM_ERROR');
}

function listData(payload, scope) {
  const items = pickItems(payload);
  const base = Array.isArray(payload) ? {} : payload;
  return { ...base, scope, count: items.length, items };
}

function singleData(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    fail('上游单对象响应格式异常', 'OBJECT_UPSTREAM_ERROR');
  }
  return payload;
}

function ref(address) {
  return `${ADAPTER_ID}@${address}`;
}

function linksFor(type) {
  const account = { ref: ref('account=current'), text: '当前账户与额度' };
  const templates = { ref: ref('templates=mine'), text: '当前账户模板' };
  const renders = { ref: ref('renders=recent'), text: '最近渲染记录' };
  if (type === 'account') return { templates, renders };
  if (type === 'template') return { account, renders };
  return { account, templates };
}

export async function resolve(address, _options, ctx) {
  const route = ROUTES[address];
  if (!route) fail('未知地址', 'OBJECT_INVALID_REF');
  const payload = await callRead(route.tool, route.args, ctx);
  const data = route.kind === 'list'
    ? listData(payload, route.scope)
    : singleData(payload);
  return { type: route.type, data, links: linksFor(route.type) };
}
