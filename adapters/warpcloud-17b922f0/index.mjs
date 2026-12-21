const ADAPTER_ID = 'warpcloud-17b922f0';
const ACCOUNT_SOURCE = 'warpcloud_account';
const GUIDE_SOURCE = 'warpcloud_guide';

const GUIDE_TOPICS = new Set([
  'warpcloud',
  'build-app',
  'app-design',
  'app-database',
  'make-form',
  'local-to-live',
  'app-runtime',
  'app-sign-in',
  'app-storage',
  'app-schedules',
  'app-frameworks',
  'app-templates',
  'share',
  'page-ready',
  'client-delivery',
  'projects-and-domains',
  'access',
  'status',
  'troubleshoot',
]);

const AUTH_PATTERN = /(sign(?:ed)?[ -]?in|log(?:ged)?[ -]?in|unauthori[sz]ed|not authenticated|not connected|authentication required|authorization required|connect (?:your )?warpcloud|oauth|token (?:expired|invalid))/i;

function objectError(message, code) {
  return Object.assign(new Error(message), { code });
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function asObject(value) {
  return isObject(value) ? value : {};
}

function nonEmptyString(value) {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : '';
}

function safeStringify(value) {
  if (value === undefined || value === null) return '';
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value);
  } catch {
    return '';
  }
}

function classifyFailure(message) {
  const detail = nonEmptyString(message) || '未知上游错误';
  if (AUTH_PATTERN.test(detail)) {
    return objectError(
      'WarpCloud 需要已登录的授权会话；请先在 MCP 客户端完成 WarpCloud 登录并允许访问。',
      'OBJECT_AUTH_REQUIRED',
    );
  }
  return objectError(`WarpCloud 读取失败：${detail.slice(0, 300)}`, 'OBJECT_UNAVAILABLE');
}

function mapCallError(error) {
  if (error && error.code && String(error.code).startsWith('OBJECT_')) return error;
  const message = error instanceof Error ? error.message : String(error ?? '');
  return classifyFailure(message);
}

function resultText(result) {
  if (!result || !Array.isArray(result.content)) return '';
  const parts = result.content
    .filter(block => block && block.type === 'text' && typeof block.text === 'string')
    .map(block => block.text);
  return parts.join('\n').trim();
}

function errorText(result) {
  return resultText(result) || safeStringify(result.structuredContent);
}

function parseText(text) {
  if (!text) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function parsePayload(result) {
  if (!isObject(result)) {
    throw objectError('WarpCloud 返回空响应。', 'OBJECT_UNAVAILABLE');
  }
  if (result.isError) {
    throw classifyFailure(errorText(result));
  }
  const text = resultText(result);
  const structured = result.structuredContent;
  const parsed = parseText(text);
  if (structured === undefined && parsed === undefined && text === '') {
    throw objectError('WarpCloud 返回内容为空。', 'OBJECT_UNAVAILABLE');
  }
  return { structured, parsed, text };
}

function pickString(...values) {
  for (const value of values) {
    if (typeof value === 'string' && value.trim() !== '') return value.trim();
  }
  return '';
}

function accountData(payload) {
  const value = payload.structured ?? payload.parsed ?? payload.text;
  const object = asObject(value);
  if (Object.keys(object).length) return object;
  const text = nonEmptyString(typeof value === 'string' ? value : payload.text);
  if (text) return { content: text };
  throw objectError('WarpCloud 账户信息为空。', 'OBJECT_UNAVAILABLE');
}

function guideContent(payload) {
  const structured = asObject(payload.structured);
  const parsed = asObject(payload.parsed);
  const inline = typeof payload.parsed === 'string' ? payload.parsed : '';
  const content = pickString(
    payload.text,
    structured.content,
    structured.text,
    structured.guide,
    parsed.content,
    parsed.text,
    parsed.guide,
    inline,
  );
  if (content) return content;
  if (payload.structured === undefined) {
    throw objectError('WarpCloud 指南内容为空。', 'OBJECT_UNAVAILABLE');
  }
  const serialized = safeStringify(payload.structured);
  if (!serialized || serialized === '{}' || serialized === 'null') {
    throw objectError('WarpCloud 指南内容为空。', 'OBJECT_UNAVAILABLE');
  }
  return serialized;
}

async function callSource(ctx, source, args) {
  try {
    return await ctx.mcp.call(source, args);
  } catch (error) {
    throw mapCallError(error);
  }
}

async function resolveAccount(ctx) {
  const result = await callSource(ctx, ACCOUNT_SOURCE, {});
  return { type: 'account', data: accountData(parsePayload(result)) };
}

async function resolveGuide(topic, ctx) {
  if (!GUIDE_TOPICS.has(topic)) {
    throw objectError(`未知的指南主题：${topic}`, 'OBJECT_INVALID_REF');
  }
  const result = await callSource(ctx, GUIDE_SOURCE, { topic });
  const data = { topic, content: guideContent(parsePayload(result)) };
  return { type: 'guide', data };
}

function stripAdapter(address) {
  const raw = String(address ?? '').trim();
  const prefix = `${ADAPTER_ID}@`;
  return raw.startsWith(prefix) ? raw.slice(prefix.length) : raw;
}

export async function resolve(address, options, ctx) {
  const body = stripAdapter(address);
  if (body === 'account=self') return resolveAccount(ctx);
  const guide = /^guide=([a-z0-9-]+)$/.exec(body);
  if (guide) return resolveGuide(guide[1], ctx);
  throw objectError('未知地址；可用对象：account=self、guide=<主题>。', 'OBJECT_INVALID_REF');
}
