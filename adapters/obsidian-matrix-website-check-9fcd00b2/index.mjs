const ADAPTER = 'obsidian-matrix-website-check-9fcd00b2';
const CHECK_SOURCE = 'obsidian_matrix_website_check_free_website_check';
const PLANS_SOURCE = 'obsidian_matrix_website_check_list_plans';
const ADDRESS = new RegExp(`^${ADAPTER}@([a-z_]+)=(.*)$`);

function invalidRef(message) {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function upstreamError(message) {
  return Object.assign(new Error(message), { code: 'UPSTREAM_ERROR' });
}

function asObject(value, message) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw upstreamError(message);
  }
  return value;
}

function errorText(result) {
  const part = Array.isArray(result.content)
    ? result.content.find((item) => item?.type === 'text' && typeof item.text === 'string')
    : null;
  return part?.text?.slice(0, 300) || '未知错误';
}

function readTextJson(content) {
  if (!Array.isArray(content)) return null;
  for (const part of content) {
    if (part?.type !== 'text' || typeof part.text !== 'string') continue;
    try {
      const value = JSON.parse(part.text);
      if (value && typeof value === 'object' && !Array.isArray(value)) return value;
    } catch {
      // 非 JSON 的说明文字不视为数据。
    }
  }
  return null;
}

function decodeResult(result) {
  if (!result || typeof result !== 'object') {
    throw upstreamError('上游未返回结果');
  }
  if (result.isError) {
    throw upstreamError(`上游调用失败：${errorText(result)}`);
  }
  if (result.structuredContent !== undefined) {
    return asObject(result.structuredContent, '上游结构化数据格式不符合预期');
  }
  const parsed = readTextJson(result.content);
  if (parsed) return parsed;
  throw upstreamError('上游未返回可解析的 JSON 数据');
}

async function callSource(ctx, source, args) {
  if (!ctx?.mcp || typeof ctx.mcp.call !== 'function') {
    throw upstreamError('MCP 调用上下文不可用');
  }
  const result = await ctx.mcp.call(source, args);
  return decodeResult(result);
}

function validTarget(value) {
  if (!value || /\s/.test(value)) {
    throw invalidRef('网站检查目标不能为空或包含空白字符');
  }
  return value;
}

async function resolveWebsiteCheck(target, ctx) {
  const targetUrl = validTarget(target);
  const data = await callSource(ctx, CHECK_SOURCE, { target_url: targetUrl });
  return { type: 'website_check', data };
}

async function resolvePlans(target, ctx) {
  if (target !== 'current') {
    throw invalidRef('方案目录仅支持地址 plans=current');
  }
  const data = await callSource(ctx, PLANS_SOURCE, {});
  return { type: 'plans', data };
}

export async function resolve(address, options, ctx) {
  if (typeof address !== 'string') {
    throw invalidRef('地址必须是字符串');
  }
  const match = ADDRESS.exec(address);
  if (!match) {
    throw invalidRef('未知地址');
  }
  const [, type, target] = match;
  if (type === 'website_check') return resolveWebsiteCheck(target, ctx);
  if (type === 'plans') return resolvePlans(target, ctx);
  throw invalidRef('未知对象类型');
}
