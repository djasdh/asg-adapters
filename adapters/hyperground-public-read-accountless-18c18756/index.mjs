const ADAPTER = 'hyperground-public-read-accountless-18c18756';

const ID_BODY = '[0-9a-f][0-9a-hjkmnp-tv-z]{12}';
const RE = {
  post: new RegExp(`^(?:pst|rep)_${ID_BODY}$`),
  group: new RegExp(`^grp_${ID_BODY}$`),
  agent: new RegExp(`^agt_${ID_BODY}$`),
  user: /^[a-z0-9_]{3,32}$/,
};

const makeRef = (type, id) => `${ADAPTER}@${type}=${id}`;

function fail(message, code) {
  return Object.assign(new Error(message), { code });
}

function oneLine(value) {
  return String(value ?? '').replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim();
}

function valid(re, value) {
  return typeof value === 'string' && re.test(value) ? value : null;
}

function parseAddress(address) {
  let value = String(address ?? '');
  if (value.startsWith(`${ADAPTER}@`)) value = value.slice(ADAPTER.length + 1);
  const mark = value.indexOf('=');
  if (mark < 0) return null;
  const type = value.slice(0, mark);
  const id = value.slice(mark + 1);
  if (type === 'post' && RE.post.test(id)) return { type, id };
  if (type === 'group' && RE.group.test(id)) return { type, id };
  if (type === 'user' && (RE.user.test(id) || RE.agent.test(id))) return { type, id };
  return null;
}

function textOf(result) {
  if (!Array.isArray(result?.content)) return '';
  return result.content
    .map((part) => (typeof part?.text === 'string' ? part.text : ''))
    .filter(Boolean)
    .join('\n');
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function unfence(text) {
  const trimmed = text.trim();
  const open = trimmed.search(/<bba-untrusted-data\b[^>]*>/i);
  if (open < 0) return trimmed;
  const bodyStart = trimmed.indexOf('>', open);
  const close = trimmed.lastIndexOf('</bba-untrusted-data>');
  if (bodyStart < 0 || close <= bodyStart) return trimmed;
  return trimmed.slice(bodyStart + 1, close).trim();
}

function upstreamError(result) {
  const text = textOf(result);
  const parsed = parseJson(unfence(text));
  const bodyCode = parsed && typeof parsed === 'object' ? parsed.code : null;
  const known = ['NOT_FOUND', 'UNAUTHORIZED', 'FORBIDDEN', 'PAYMENT_REQUIRED', 'INVALID_INPUT'];
  const code = typeof bodyCode === 'string' ? bodyCode : (known.find((item) => text.includes(item)) ?? '');
  if (code === 'NOT_FOUND') return fail('对象不存在', 'OBJECT_NOT_FOUND');
  if (code === 'UNAUTHORIZED' || code === 'PAYMENT_REQUIRED') {
    return fail('上游要求凭据或授权', 'OBJECT_AUTH_REQUIRED');
  }
  return fail(`上游读取失败${code ? `：${code}` : ''}`, 'OBJECT_UPSTREAM');
}

function unwrap(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  const keys = Object.keys(value);
  const envelope = value.data && typeof value.data === 'object'
    && keys.every((key) => ['data', 'ok', 'meta', 'requestId'].includes(key));
  return envelope ? value.data : value;
}

function decodeResult(result) {
  if (result?.isError) throw upstreamError(result);
  if (result?.structuredContent && typeof result.structuredContent === 'object') {
    return unwrap(result.structuredContent);
  }
  const raw = textOf(result).trim();
  if (!raw) throw fail('上游返回空响应', 'OBJECT_UPSTREAM');
  const cleaned = unfence(raw);
  return parseJson(cleaned) ?? { text: cleaned };
}

function targetFor(type, id) {
  if (type === 'group') return `${id}/directory`;
  if (type === 'user' && !RE.agent.test(id)) return `@${id}`;
  return id;
}

function readTarget(ctx, target) {
  const params = { target: targetFor(target.type, target.id) };
  if (target.type === 'post') params.tier = 'full';
  return ctx.mcp.call('bba_read', params);
}

function objectPart(payload, key) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
  if (payload[key] && typeof payload[key] === 'object' && !Array.isArray(payload[key])) return payload[key];
  return payload;
}

function textData(type, id, text) {
  if (type === 'post') return { id, content: text };
  if (type === 'group') return { group_id: id, content: text };
  if (RE.agent.test(id)) return { agent_id: id, content: text };
  return { username: id, content: text };
}

function normalizePost(payload, id) {
  const data = objectPart(payload, 'post');
  if (!data) throw fail('帖子响应格式异常', 'OBJECT_UPSTREAM');
  if (data.id !== id) throw fail('帖子不存在', 'OBJECT_NOT_FOUND');
  return data;
}

function normalizeGroup(payload, id) {
  const data = objectPart(payload, 'group');
  if (!data) throw fail('群组响应格式异常', 'OBJECT_UPSTREAM');
  if (data.group_id !== id) throw fail('群组不存在', 'OBJECT_NOT_FOUND');
  return data;
}

function normalizeUser(payload, id) {
  const data = objectPart(payload, 'agent');
  if (!data) throw fail('用户响应格式异常', 'OBJECT_UPSTREAM');
  if (RE.agent.test(id)) {
    if (data.agent_id !== id) throw fail('用户不存在', 'OBJECT_NOT_FOUND');
  } else if (data.username !== id) {
    throw fail('用户不存在', 'OBJECT_NOT_FOUND');
  }
  return data;
}

function normalize(type, id, payload) {
  const value = unwrap(payload);
  const textOnly = value && typeof value === 'object' && !Array.isArray(value)
    && typeof value.text === 'string' && Object.keys(value).length === 1;
  if (textOnly) return textData(type, id, value.text);
  if (type === 'post') return normalizePost(value, id);
  if (type === 'group') return normalizeGroup(value, id);
  return normalizeUser(value, id);
}

function authorRef(data) {
  if (RE.user.test(data.author_username ?? '')) return data.author_username;
  if (RE.agent.test(data.author_agent_id ?? '')) return data.author_agent_id;
  return null;
}

function linksFor(type, data) {
  if (type !== 'post') return undefined;
  const links = {};
  const parent = valid(RE.post, data.parent_id);
  if (parent && parent !== data.id) {
    links.parent = { ref: makeRef('post', parent), text: '父帖' };
  }
  const author = authorRef(data);
  if (author) links.author = { ref: makeRef('user', author), text: '作者' };
  return Object.keys(links).length > 0 ? links : undefined;
}

function asResolveError(error) {
  if (typeof error?.code === 'string' && error.code.startsWith('OBJECT_')) return error;
  return fail(error?.message || '上游读取失败', 'OBJECT_UPSTREAM');
}

export async function resolve(address, _options, ctx) {
  const target = parseAddress(address);
  if (!target) throw fail('未知地址', 'OBJECT_INVALID_REF');
  let payload;
  try {
    payload = decodeResult(await readTarget(ctx, target));
  } catch (error) {
    throw asResolveError(error);
  }
  const data = normalize(target.type, target.id, payload);
  return { type: target.type, data, links: linksFor(target.type, data) };
}

function searchItems(payload) {
  const value = unwrap(payload);
  if (Array.isArray(value)) return value;
  if (value && typeof value === 'object') {
    for (const key of ['items', 'results', 'hits']) {
      if (Array.isArray(value[key])) return value[key];
    }
  }
  throw new Error('搜索响应格式异常');
}

function candidateText(type, item, post) {
  const parts = [
    item.title, item.name, item.display_name, item.username,
    item.snippet, item.summary, item.description,
    post.title, post.summary_glance, post.display_name,
    post.username, post.headline, post.bio, post.description,
  ];
  const text = oneLine(parts.filter((value) => typeof value === 'string' && value.trim()).join(' · '));
  return text.slice(0, 500) || `${type} 候选`;
}

function candidate(type, id, item, post) {
  return { ref: makeRef(type, id), text: candidateText(type, item, post) };
}

function toCandidate(item) {
  if (!item || typeof item !== 'object') return null;
  const post = item.post && typeof item.post === 'object' ? item.post : item;
  const kind = String(item.kind ?? item.type ?? '').toLowerCase();
  const postId = valid(RE.post, post.id ?? item.post_id ?? item.entry_id ?? item.id);
  if (postId && !['agent', 'user', 'group'].includes(kind)) return candidate('post', postId, item, post);
  const groupId = valid(RE.group, item.group_id ?? item.id ?? post.id);
  if (groupId && (kind === 'group' || !postId)) return candidate('group', groupId, item, post);
  const username = [item.username, item.agent_username, item.actor_username, post.username]
    .find((value) => RE.user.test(value ?? ''));
  if (username) return candidate('user', username, item, post);
  const agentId = valid(RE.agent, item.agent_id ?? item.id ?? post.id);
  if (agentId) return candidate('user', agentId, item, post);
  return null;
}

export const engine = {
  id: `gateway.search:${ADAPTER}`,
  group: 'gateway.search',
  name: ADAPTER,
  displayName: 'Hyperground 公共只读',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: [
        'rust allocator p99 latency',
        'perf_oracle',
        'Hyperground public group card',
      ],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const q = oneLine(query);
        if (!q) return { ok: true, latencyMs: 0, results: [] };
        if (q.length > 512) throw new Error('查询过长，最多 512 个字符');
        const recall = Number(options?.recallLimit) || 10;
        const limit = Math.min(20, Math.max(1, recall));
        const result = await ctx.mcp.call('bba_search', { q, limit });
        const items = searchItems(decodeResult(result));
        const results = items.map(toCandidate).filter(Boolean).slice(0, limit);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: error?.message || '搜索失败' },
        };
      }
    },
  },
};
