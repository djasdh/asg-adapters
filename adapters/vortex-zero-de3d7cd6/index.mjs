const ADAPTER_ID = 'vortex-zero-de3d7cd6';
const ICON_SETS = new Set(['lucide', 'heroicons']);
const ICON_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

const SOURCE = {
  findIcon: 'vz_find_icon',
  chatInbox: 'vz_chat_inbox',
  readSubmissions: 'vz_read_submissions',
};

const CREDENTIAL_SPECS = {
  chat: { tool: SOURCE.chatInbox, idKey: 'box_id', action: '读取聊天收件箱' },
  form: { tool: SOURCE.readSubmissions, idKey: 'form_id', action: '读取表单提交' },
};

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function invalid(message = '地址无效') {
  return fail(message, 'OBJECT_INVALID_REF');
}

function abortIfNeeded(signal) {
  if (signal?.aborted) throw fail('请求已取消', 'OBJECT_CANCELLED');
}

function oneLine(value, max = 240) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function contentText(result) {
  if (!Array.isArray(result?.content)) return '';
  return result.content
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
}

function upstreamFailure(action, detail) {
  const text = oneLine(detail, 200);
  if (/unauthor|forbidden|missing.*(?:token|key)|invalid.*(?:token|key)|owner_token|\b401\b|\b403\b/i.test(detail)) {
    return fail(`${action}失败：需要有效的读取凭据`, 'OBJECT_AUTH_REQUIRED');
  }
  if (/not.?found|\b404\b|不存在/i.test(detail)) {
    return fail(`${action}失败：对象不存在`, 'OBJECT_NOT_FOUND');
  }
  return fail(text ? `${action}失败：${text}` : `${action}失败`, 'OBJECT_UPSTREAM_ERROR');
}

function readResult(result, action) {
  if (!result || result.isError) {
    throw upstreamFailure(action, result ? contentText(result) : '');
  }
  if (result.structuredContent != null) return result.structuredContent;
  const text = contentText(result);
  if (!text) throw fail(`${action}返回为空`, 'OBJECT_UPSTREAM_ERROR');
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

function callTool(ctx, source, args, options) {
  abortIfNeeded(options?.signal);
  if (!ctx?.mcp || typeof ctx.mcp.call !== 'function') {
    throw fail('MCP 上下文不可用', 'OBJECT_UPSTREAM_ERROR');
  }
  return ctx.mcp.call(source, args, options);
}

function extractIcons(payload) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') {
    throw fail('图标响应格式无法识别', 'OBJECT_UPSTREAM_ERROR');
  }
  for (const key of ['icons', 'results', 'items']) {
    if (Array.isArray(payload[key])) return payload[key];
  }
  if (payload.data) return extractIcons(payload.data);
  throw fail('图标响应格式无法识别', 'OBJECT_UPSTREAM_ERROR');
}

function readIconRecord(raw, fallbackSet) {
  if (!raw || typeof raw !== 'object') return null;
  const set = String(raw.set ?? fallbackSet ?? '').toLowerCase();
  const name = String(raw.name ?? '').trim();
  if (!ICON_SETS.has(set) || !ICON_NAME.test(name)) return null;
  return { ...raw, set, name };
}

function iconRef(icon) {
  return `${ADAPTER_ID}@icon=${icon.set}:${icon.name}`;
}

function formatIconResult(icon) {
  const meta = [icon.set, icon.license].filter(Boolean).join(' · ');
  const text = meta ? `${icon.name} · ${meta}` : icon.name;
  return { ref: iconRef(icon), text: oneLine(text, 300) };
}

function formatIconResults(icons) {
  const seen = new Set();
  const results = [];
  for (const icon of icons) {
    if (!icon) continue;
    const key = `${icon.set}:${icon.name}`;
    if (seen.has(key)) continue;
    seen.add(key);
    results.push(formatIconResult(icon));
  }
  return results;
}

function clampLimit(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 8;
  return Math.min(20, Math.max(1, Math.floor(n)));
}

function searchFailure(started, error) {
  return {
    ok: false,
    latencyMs: Date.now() - started,
    error: {
      kind: 'api',
      message: oneLine(error?.message ?? error ?? '搜索失败', 300),
    },
  };
}

async function searchIcons(query, options, ctx) {
  const started = Date.now();
  const q = oneLine(query, 200);
  if (!q) return searchFailure(started, '查询词不能为空');
  try {
    const args = { query: q, set: 'all', limit: clampLimit(options?.recallLimit) };
    const result = await callTool(ctx, SOURCE.findIcon, args, { signal: options?.signal });
    const icons = extractIcons(readResult(result, '图标搜索')).map((raw) => readIconRecord(raw));
    return {
      ok: true,
      latencyMs: Date.now() - started,
      results: formatIconResults(icons),
    };
  } catch (error) {
    return searchFailure(started, error);
  }
}

function parseIconAddress(address) {
  const match = /^icon=(lucide|heroicons):([A-Za-z0-9][A-Za-z0-9_-]*)$/i.exec(address);
  if (!match) throw invalid('图标地址应为 icon=<set>:<name>');
  return { set: match[1].toLowerCase(), name: match[2] };
}

async function resolveIcon(address, signal, ctx) {
  const { set, name } = parseIconAddress(address);
  const result = await callTool(
    ctx,
    SOURCE.findIcon,
    { query: name, set, limit: 20 },
    { signal },
  );
  const icons = extractIcons(readResult(result, '图标读取')).map((raw) => readIconRecord(raw, set));
  const found = icons.find((icon) => icon && icon.set === set && icon.name === name);
  if (!found) throw fail('未找到指定图标', 'OBJECT_NOT_FOUND');
  return { type: 'icon', data: found };
}

function parseCredentialAddress(address, type, idKey) {
  const prefix = `${type}?`;
  if (!address.startsWith(prefix)) throw invalid();
  const params = new URLSearchParams(address.slice(prefix.length));
  const id = params.get(idKey);
  const token = params.get('owner_token');
  if (!id || !token) throw invalid(`缺少 ${idKey} 或 owner_token`);
  return { id, token };
}

async function resolveCredential(type, address, signal, ctx) {
  const spec = CREDENTIAL_SPECS[type];
  const { id, token } = parseCredentialAddress(address, type, spec.idKey);
  const args = { [spec.idKey]: id, owner_token: token };
  const result = await callTool(ctx, spec.tool, args, { signal });
  return { type, data: readResult(result, spec.action) };
}

export async function resolve(address, options, ctx) {
  const signal = options?.signal;
  abortIfNeeded(signal);
  if (typeof address !== 'string') throw invalid();
  if (address.startsWith('icon=')) return resolveIcon(address, signal, ctx);
  if (address.startsWith('chat?')) return resolveCredential('chat', address, signal, ctx);
  if (address.startsWith('form?')) return resolveCredential('form', address, signal, ctx);
  throw invalid();
}

export const engine = {
  id: 'gateway.search:vortex-zero-de3d7cd6',
  group: 'gateway.search',
  name: 'vortex-zero-de3d7cd6',
  displayName: 'Vortex Zero 图标',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['shield', 'arrow right', 'sparkles'],
    },
  ],
  runtime: { kind: 'search', search: searchIcons },
};
