const TOOLS = Object.freeze({
  file: 'preflight_amazon_flat_file',
  audio: 'check_audio_loudness_compliance',
  game: 'inspect_game_audio_header',
  subtitle: 'validate_subtitles',
});

const KEY_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const RESERVED_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const AUTH_RE = /\b(?:401|403)\b|unauthori[sz]ed|authentication required/i;

function invalidRef(message) {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function upstreamFailure(message) {
  return Object.assign(new Error(message), { code: 'OBJECT_UPSTREAM_ERROR' });
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function assertArgKeys(args) {
  const keys = Object.keys(args);
  if (keys.length > 64) throw invalidRef('参数数量超过限制');
  for (const key of keys) {
    if (!KEY_RE.test(key) || RESERVED_KEYS.has(key)) throw invalidRef('参数名无效');
  }
}

function parseArgs(raw) {
  let args;
  try {
    args = JSON.parse(raw);
  } catch {
    throw invalidRef('地址中的参数不是合法 JSON');
  }
  if (!isRecord(args)) throw invalidRef('地址中的参数必须是 JSON 对象');
  assertArgKeys(args);
  return args;
}

function textPayload(response) {
  const blocks = Array.isArray(response?.content) ? response.content : [];
  const block = blocks.find(
    (item) => item?.type === 'text' && typeof item.text === 'string' && item.text.trim(),
  );
  return block?.text;
}

function parseTextPayload(response) {
  const text = textPayload(response);
  if (!text) throw upstreamFailure('上游未返回可解析的数据');
  try {
    return JSON.parse(text);
  } catch {
    throw upstreamFailure('上游返回内容不是合法 JSON');
  }
}

function readData(response) {
  const data = response?.structuredContent ?? parseTextPayload(response);
  if (!isRecord(data)) throw upstreamFailure('上游返回的数据格式无效');
  return data;
}

function toolFailure(response) {
  const text = textPayload(response);
  const message = text ? text.trim().slice(0, 500) : '上游工具执行失败';
  const code = AUTH_RE.test(message) ? 'OBJECT_AUTH_REQUIRED' : 'OBJECT_UPSTREAM_ERROR';
  return Object.assign(new Error(message), { code });
}

export async function resolve(address, _options, ctx) {
  const at = address.indexOf('=');
  if (at <= 0) throw invalidRef('地址格式应为 <类型>=<JSON 参数对象>');

  const type = address.slice(0, at);
  const tool = TOOLS[type];
  if (!tool) throw invalidRef(`未知对象类型: ${type}`);

  const args = parseArgs(address.slice(at + 1));
  const response = await ctx.mcp.call(tool, args);
  if (response?.isError) throw toolFailure(response);

  return { type, data: readData(response) };
}
