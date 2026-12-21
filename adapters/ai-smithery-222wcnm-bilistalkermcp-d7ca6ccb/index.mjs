const ADAPTER_ID = 'ai-smithery-222wcnm-bilistalkermcp-d7ca6ccb';
const SOURCE = {
  searchUsers: 'bilistalker_search_users',
  userSnapshot: 'bilistalker_get_user_snapshot',
  videoDetail: 'bilistalker_get_video_detail',
};

function errorMessage(error) {
  const message = error && error.message ? error.message : String(error);
  return message.replace(/\s+/g, ' ').trim().slice(0, 1000) || '上游调用失败';
}

function parsePayload(result) {
  if (!result || typeof result !== 'object') throw new Error('上游返回为空');
  if (result.structuredContent !== undefined) return result.structuredContent;
  const content = Array.isArray(result.content) ? result.content : [];
  const part = content.find((item) => item && item.type === 'text' && typeof item.text === 'string');
  if (!part) return null;
  try {
    return JSON.parse(part.text);
  } catch {
    return part.text;
  }
}

async function callUpstream(ctx, source, args, signal) {
  if (signal && signal.aborted) throw Object.assign(new Error('请求已取消'), { code: 'OBJECT_CANCELLED' });
  const result = await ctx.mcp.call(source, args);
  const payload = parsePayload(result);
  if (result && result.isError) {
    const text = typeof payload === 'string' ? payload : JSON.stringify(payload);
    const error = new Error(text || '上游工具调用失败');
    if (/auth|login|cookie|401|403|token|sessdata/i.test(text || '')) error.code = 'OBJECT_AUTH_REQUIRED';
    throw error;
  }
  if (payload === null || payload === undefined) throw new Error('上游未返回数据');
  return payload;
}

function invalidRef(message) {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function parseAddress(address) {
  if (typeof address !== 'string') throw invalidRef('地址必须是字符串');
  const separator = address.indexOf('=');
  if (separator < 1) throw invalidRef('地址格式应为 user=<UID或用户名> 或 video=<BV号>');
  let value;
  try {
    value = decodeURIComponent(address.slice(separator + 1)).trim();
  } catch {
    throw invalidRef('地址中的标识编码无效');
  }
  if (!value) throw invalidRef('地址缺少对象标识');
  return { type: address.slice(0, separator), value };
}

export async function resolve(address, context, ctx) {
  const signal = context && context.signal;
  const { type, value } = parseAddress(address);
  if (type === 'user') {
    const data = await callUpstream(ctx, SOURCE.userSnapshot, {
      user_id_or_username: value,
      video_limit: 5,
      dynamic_limit: 5,
      article_limit: 0,
    }, signal);
    return { type: 'user', data };
  }
  if (type === 'video') {
    const data = await callUpstream(ctx, SOURCE.videoDetail, {
      bvid: value,
      fetch_subtitles: true,
      subtitle_max_chars: 12000,
    }, signal);
    return { type: 'video', data };
  }
  throw invalidRef('未知对象类型：' + type);
}

function pickItems(data) {
  if (Array.isArray(data)) return data;
  if (!data || typeof data !== 'object') return [];
  for (const key of ['users', 'results', 'items', 'list', 'data']) {
    const value = data[key];
    if (Array.isArray(value)) return value;
    if (Array.isArray(value?.items)) return value.items;
  }
  return [];
}

function firstString(object, keys) {
  if (!object || typeof object !== 'object') return '';
  for (const key of keys) {
    const value = object[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  }
  return '';
}

function userRef(item) {
  const id = firstString(item, ['mid', 'uid', 'user_id', 'id', 'uname', 'name', 'username']);
  return id ? 'user=' + encodeURIComponent(id) : '';
}

function userText(item) {
  const name = firstString(item, ['uname', 'name', 'username', 'nickname']);
  const uid = firstString(item, ['mid', 'uid', 'user_id', 'id']);
  const sign = firstString(item, ['sign', 'usign', 'description', 'bio']);
  const parts = [name, uid ? 'UID ' + uid : '', sign].filter(Boolean);
  const fallback = typeof item === 'string' ? item : JSON.stringify(item) || '';
  return (parts.join(' · ') || fallback).replace(/\s+/g, ' ').trim().slice(0, 500);
}

function normalizeLimit(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 5;
  return Math.min(20, Math.max(1, Math.trunc(number)));
}

export const engine = {
  id: 'gateway.search:' + ADAPTER_ID,
  group: 'gateway.search',
  name: ADAPTER_ID,
  displayName: 'Bilibili 用户搜索',
  capabilities: () => [{ category: 'general', requiresQuery: true, examples: ['中文 用户'] }],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      const keyword = typeof query === 'string' ? query.trim() : '';
      if (!keyword) {
        return { ok: false, latencyMs: 0, error: { kind: 'invalid', message: '搜索关键词不能为空' } };
      }
      try {
        const data = await callUpstream(ctx, SOURCE.searchUsers, {
          keyword,
          limit: normalizeLimit(options && options.recallLimit),
        }, options && options.signal);
        const results = [];
        for (const item of pickItems(data)) {
          const ref = userRef(item);
          if (ref) results.push({ ref, text: userText(item) });
        }
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: errorMessage(error) },
        };
      }
    },
  },
};
