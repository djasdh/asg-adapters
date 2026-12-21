const ADAPTER_ID = 'youtube-tiktok-creator-email-finder-71fbd533';
const SOURCE = 'creator_leads';

function objectError(message, code) {
  return Object.assign(new Error(message), { code });
}

function errorText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  const text = content
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join(' ')
    .trim();
  return text || result?.message || '上游工具返回错误';
}

function upstreamError(result) {
  const message = errorText(result);
  const auth = /401|unauthor|forbidden|auth|token/i.test(message);
  return objectError(message, auth ? 'OBJECT_AUTH_REQUIRED' : 'UPSTREAM_ERROR');
}

function parseTextContent(content) {
  const parts = Array.isArray(content) ? content : [];
  const text = parts
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('')
    .trim();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    throw objectError('上游返回的内容不是 JSON', 'UPSTREAM_ERROR');
  }
}

function pickRows(payload) {
  if (Array.isArray(payload)) {
    return payload.filter((row) => row && typeof row === 'object' && !Array.isArray(row));
  }
  if (!payload || typeof payload !== 'object') return null;
  for (const key of ['items', 'data', 'results', 'rows']) {
    if (Array.isArray(payload[key])) {
      return payload[key].filter((row) => row && typeof row === 'object' && !Array.isArray(row));
    }
  }
  return null;
}

function extractRows(result) {
  if (!result) throw objectError('上游未返回响应', 'UPSTREAM_ERROR');
  if (result.isError) throw upstreamError(result);
  const payload = result.structuredContent ?? parseTextContent(result.content);
  const rows = pickRows(payload);
  if (!rows) throw objectError('无法识别上游响应中的结果列表', 'UPSTREAM_ERROR');
  return rows;
}

async function fetchRows(input, signal, ctx) {
  const result = await ctx.mcp.call(SOURCE, input, { signal });
  return extractRows(result);
}

function parseProfileAddress(address) {
  const match = /^profile=(.+)$/.exec(address);
  if (!match) throw objectError('未知地址，应为 profile=<频道handle>', 'OBJECT_INVALID_REF');
  let value;
  try {
    value = decodeURIComponent(match[1]).trim();
  } catch {
    throw objectError('频道标识编码无效', 'OBJECT_INVALID_REF');
  }
  if (!value || /[\s\u0000-\u001f]/.test(value)) {
    throw objectError('频道标识为空或包含非法字符', 'OBJECT_INVALID_REF');
  }
  return value;
}

function normalizeChannel(value) {
  if (value.startsWith('@')) return value;
  if (/^https?:\/\//i.test(value)) return value;
  if (/^UC[\w-]{10,}$/.test(value)) return value;
  return '@' + value;
}

export async function resolve(address, { signal }, ctx) {
  const channel = normalizeChannel(parseProfileAddress(address));
  const rows = await fetchRows(
    { platforms: ['youtube'], channels: [channel], maxCreators: 1 },
    signal,
    ctx
  );
  if (rows.length === 0) {
    throw objectError('未找到该创作者，或上游未返回数据', 'OBJECT_NOT_FOUND');
  }
  return { type: 'profile', data: rows[0] };
}

function clampLimit(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 10;
  return Math.min(300, Math.max(1, Math.floor(number)));
}

function summarizeRow(row, handle) {
  const parts = ['频道 @' + handle.replace(/^@/, '')];
  const email = typeof row.email === 'string' ? row.email.trim() : '';
  if (email) {
    parts.push('邮箱 ' + email);
    if (typeof row.email_status === 'string' && row.email_status) {
      parts.push('状态 ' + row.email_status);
    }
  } else {
    parts.push('邮箱未公开');
  }
  if (row.followers !== undefined && row.followers !== null) {
    parts.push('粉丝 ' + row.followers);
  }
  if (typeof row.matched_keyword === 'string' && row.matched_keyword) {
    parts.push('关键词 ' + row.matched_keyword);
  }
  return parts.join(' | ').replace(/[\r\n]+/g, ' ');
}

function rowToResult(row) {
  const handle = typeof row?.handle === 'string' ? row.handle.trim() : '';
  if (!handle) return null;
  return {
    ref: ADAPTER_ID + '@profile=' + encodeURIComponent(handle),
    text: summarizeRow(row, handle)
  };
}

export const engine = {
  id: 'gateway.search:youtube-tiktok-creator-email-finder-71fbd533',
  group: 'gateway.search',
  name: 'youtube-tiktok-creator-email-finder-71fbd533',
  displayName: 'YouTube & TikTok 创作者邮箱查找',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['vegan meal prep']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const keyword = String(query ?? '').trim();
        if (!keyword) {
          return {
            ok: false,
            latencyMs: Date.now() - started,
            error: { kind: 'validation', message: '查询关键词不能为空' }
          };
        }
        const limit = clampLimit(options?.recallLimit);
        const rows = await fetchRows(
          { searchKeywords: [keyword], maxCreators: limit },
          options?.signal,
          ctx
        );
        const results = rows.map(rowToResult).filter(Boolean);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: String(error?.message ?? error) }
        };
      }
    }
  }
};
