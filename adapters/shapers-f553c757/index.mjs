const ADAPTER_ID = 'shapers-f553c757';
const PROFILE_REF = /^profile=([A-Za-z0-9][A-Za-z0-9_.-]{0,99})$/;
const HANDLE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/;
const LIST_KEYS = ['candidates', 'results', 'items', 'matches', 'profiles'];

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function invalidRef() {
  return fail('OBJECT_INVALID_REF', '地址格式应为 profile=<handle>，例如 profile=torvalds');
}

function classify(message) {
  const text = String(message || '').toLowerCase();
  if (/401|403|unauthor|auth|api.?key|access.?token|sign.?in|login/.test(text)) return 'OBJECT_AUTH_REQUIRED';
  if (/402|payment|billing|credit|quota|x402/.test(text)) return 'OBJECT_PAYMENT_REQUIRED';
  if (/404|not.?found|unknown|no such/.test(text)) return 'OBJECT_NOT_FOUND';
  return 'OBJECT_UNAVAILABLE';
}

function errorText(result) {
  const parts = [];
  const content = result?.content;
  if (Array.isArray(content)) {
    for (const item of content) {
      const text = item?.text;
      if (typeof text === 'string') parts.push(text);
    }
  }
  const message = result?.message;
  if (typeof message === 'string') parts.push(message);
  return parts.join(' ').replace(/\s+/g, ' ').trim();
}

function textOf(result) {
  const content = result?.content;
  if (!Array.isArray(content)) return '';
  return content
    .filter((item) => item && item.type === 'text' && typeof item.text === 'string')
    .map((item) => item.text)
    .join('\n');
}

function readPayload(result) {
  if (!result) throw fail('OBJECT_UNAVAILABLE', '上游未返回结果');
  if (result.isError) {
    const message = errorText(result);
    throw fail(classify(message), message || '上游调用失败');
  }
  if (result.structuredContent && typeof result.structuredContent === 'object') {
    return result.structuredContent;
  }
  const text = textOf(result);
  if (!text) throw fail('OBJECT_UNAVAILABLE', '上游响应为空');
  try {
    return JSON.parse(text);
  } catch {
    throw fail('OBJECT_UNAVAILABLE', '上游响应不是合法 JSON');
  }
}

function isObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function normalizeError(err) {
  if (err && typeof err.code === 'string' && err.code.startsWith('OBJECT_')) return err;
  const message = err && err.message ? err.message : '上游调用失败';
  return fail(classify(message), message);
}

function signalOpt(options) {
  return options && options.signal ? { signal: options.signal } : undefined;
}

function clean(value) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

function firstString(...values) {
  for (const value of values) {
    const text = clean(value);
    if (text) return text;
  }
  return '';
}

function firstHandle(...values) {
  for (const value of values) {
    if (typeof value === 'string' && HANDLE.test(value)) return value;
  }
  return null;
}

function handleOf(candidate) {
  if (!isObject(candidate)) return null;
  const nested = candidate.profile ?? candidate.candidate ?? candidate.person;
  if (isObject(nested)) {
    const inner = firstHandle(nested.handle, nested.username, nested.login, nested.id);
    if (inner) return inner;
  }
  return firstHandle(
    candidate.handle,
    candidate.username,
    candidate.login,
    candidate.github,
    candidate.github_handle,
    candidate.github_username,
    candidate.id,
  );
}

function lineOf(candidate, handle) {
  const name = firstString(candidate.name, candidate.display_name, candidate.full_name) || handle;
  const headline = firstString(candidate.headline, candidate.summary, candidate.bio, candidate.description);
  const text = [name, headline].filter(Boolean).join(' — ');
  return (text || handle).slice(0, 400);
}

function pickList(value) {
  if (!isObject(value)) return null;
  for (const key of LIST_KEYS) {
    if (Array.isArray(value[key])) return value[key];
  }
  return null;
}

function candidatesOf(payload) {
  if (Array.isArray(payload)) return payload;
  const direct = pickList(payload);
  if (direct) return direct;
  if (!isObject(payload)) return null;
  for (const key of ['data', 'result', 'response']) {
    const found = pickList(payload[key]);
    if (found) return found;
  }
  return null;
}

function recallLimitOf(options) {
  const limit = options && options.recallLimit;
  return Number.isFinite(limit) && limit > 0 ? Math.min(Math.floor(limit), 20) : 5;
}

function toResults(rows, limit) {
  const results = [];
  for (const row of rows) {
    if (results.length >= limit) break;
    const handle = handleOf(row);
    if (!handle) continue;
    results.push({ ref: `${ADAPTER_ID}@profile=${handle}`, text: lineOf(row, handle) });
  }
  return results;
}

function failResult(started, message) {
  return { ok: false, latencyMs: Date.now() - started, error: { kind: 'api', message } };
}

export async function resolve(address, options, ctx) {
  const match = PROFILE_REF.exec(String(address ?? ''));
  if (!match) throw invalidRef();
  let result;
  try {
    result = await ctx.mcp.call('shapers_get_profile', { profile: match[1] }, signalOpt(options));
  } catch (err) {
    throw normalizeError(err);
  }
  const data = readPayload(result);
  if (!isObject(data) || Object.keys(data).length === 0) {
    throw fail('OBJECT_UNAVAILABLE', '上游返回的档案格式无效');
  }
  return { type: 'profile', data };
}

async function search(query, options, ctx) {
  const started = Date.now();
  const q = clean(query);
  if (!q) return failResult(started, '查询不能为空');
  try {
    const result = await ctx.mcp.call('shapers_find_candidates', { query: q }, signalOpt(options));
    const rows = candidatesOf(readPayload(result));
    if (!rows) return failResult(started, '上游候选格式无法识别');
    return { ok: true, latencyMs: Date.now() - started, results: toResults(rows, recallLimitOf(options)) };
  } catch (err) {
    return failResult(started, err && err.message ? err.message : '检索失败');
  }
}

export const engine = {
  id: 'gateway.search:shapers-f553c757',
  group: 'gateway.search',
  name: 'shapers-f553c757',
  displayName: 'Shapers 人物检索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['robotics autonomy ROS 2 maintainers', 'scientists working on solid-state batteries'],
    },
  ],
  runtime: { kind: 'search', search },
};
