const ADAPTER = 'vouch-d5c93800';
const ENGINE_NAME = 'vouch-d5c93800';

function invalidRef(message) {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function textOf(result) {
  if (!Array.isArray(result?.content)) return '';
  return result.content
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n');
}

function parseToolResult(result) {
  const structured = result?.structuredContent;
  if (structured && typeof structured === 'object' && !Array.isArray(structured)) {
    return structured;
  }
  const text = textOf(result);
  if (!text) throw new Error('上游返回空结果');
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('上游返回不是合法 JSON');
  }
}

function errorCodeFor(message) {
  if (/no topic|no event|no use report|not found/i.test(message)) return 'OBJECT_NOT_FOUND';
  if (/unauthor|forbidden|auth(?:entication|orization)? required|\b401\b|\b403\b/i.test(message)) {
    return 'OBJECT_AUTH_REQUIRED';
  }
  return undefined;
}

async function callTool(ctx, name, args) {
  const result = await ctx.mcp.call(name, args);
  if (result?.isError) {
    const message = textOf(result) || '上游工具调用失败';
    const error = new Error(message);
    const code = errorCodeFor(message);
    if (code) error.code = code;
    throw error;
  }
  return parseToolResult(result);
}

function parseAddress(address) {
  if (typeof address !== 'string' || !address) throw invalidRef('地址不能为空');
  const question = address.indexOf('?');
  const head = question === -1 ? address : address.slice(0, question);
  const query = question === -1 ? '' : address.slice(question + 1);
  const eq = head.indexOf('=');
  if (eq <= 0) throw invalidRef('未知地址');
  return {
    kind: head.slice(0, eq),
    value: head.slice(eq + 1),
    params: new URLSearchParams(query),
  };
}

function decodeName(raw) {
  if (!raw) throw invalidRef('缺少主题名称');
  try {
    const name = decodeURIComponent(raw).trim();
    if (!name) throw invalidRef('缺少主题名称');
    return name;
  } catch (error) {
    if (error?.code === 'OBJECT_INVALID_REF') throw error;
    throw invalidRef('主题名称编码无效');
  }
}

function buildRef(kind, value, params = {}) {
  const query = new URLSearchParams();
  for (const [key, val] of Object.entries(params)) {
    if (val === undefined || val === null || val === '') continue;
    query.set(key, String(val));
  }
  const tail = query.toString();
  return `${ADAPTER}@${kind}=${encodeURIComponent(value)}${tail ? `?${tail}` : ''}`;
}

function cursorArgs(params, base) {
  const args = { ...base };
  const cursor = params.get('cursor');
  if (cursor) args.cursor = cursor;
  return args;
}

async function resolveApi(raw, params, ctx) {
  const name = decodeName(raw);
  const data = await callTool(ctx, 'vouch_d5c93800_topic', cursorArgs(params, { name }));
  const links = {
    reviews: { ref: buildRef('review', name), text: `${name} 的使用评价` },
  };
  if (data?.next) {
    links.next = { ref: buildRef('api', name, { cursor: data.next }), text: '下一页' };
  }
  return { type: 'api', data, links };
}

async function resolveReview(raw, params, ctx) {
  const name = decodeName(raw);
  const upstream = await callTool(ctx, 'vouch_d5c93800_topic', cursorArgs(params, { name }));
  const comments = Array.isArray(upstream?.comments) ? upstream.comments : [];
  const data = {
    topic: name,
    comments,
    verdicts: upstream?.verdicts ?? null,
  };
  const links = {
    api: { ref: buildRef('api', name), text: `${name} 的主题详情` },
  };
  if (upstream?.next) {
    links.next = { ref: buildRef('review', name, { cursor: upstream.next }), text: '下一页' };
  }
  return { type: 'review', data, links };
}

function parseAskParams(params) {
  const allowed = new Set(['since', 'topic', 'cursor']);
  for (const key of params.keys()) {
    if (!allowed.has(key)) throw invalidRef(`未知参数: ${key}`);
  }
  const args = {};
  for (const key of allowed) {
    const value = params.get(key);
    if (value) args[key] = value;
  }
  return args;
}

async function resolveTask(raw, params, ctx) {
  if (raw !== 'asked') throw invalidRef('未知任务集合地址');
  const args = parseAskParams(params);
  const upstream = await callTool(ctx, 'vouch_d5c93800_asked', args);
  const asks = Array.isArray(upstream?.asks) ? upstream.asks : [];
  const data = {
    since: upstream?.since ?? null,
    topic: upstream?.topic ?? null,
    asks,
  };
  const links = {};
  if (upstream?.next) {
    links.next = {
      ref: buildRef('task', 'asked', { ...args, cursor: upstream.next }),
      text: '下一页',
    };
  }
  return { type: 'task', data, links };
}

export async function resolve(address, _options, ctx) {
  const parsed = parseAddress(address);
  if (parsed.kind === 'api') return resolveApi(parsed.value, parsed.params, ctx);
  if (parsed.kind === 'review') return resolveReview(parsed.value, parsed.params, ctx);
  if (parsed.kind === 'task') return resolveTask(parsed.value, parsed.params, ctx);
  throw invalidRef('未知地址');
}

function topicSummary(topic) {
  const name = typeof topic?.topic === 'string' ? topic.topic : '';
  const title = typeof topic?.title === 'string' && topic.title ? topic.title : name;
  const summary = typeof topic?.summary === 'string' ? topic.summary : '';
  return `${title}：${summary}`.replace(/\s+/g, ' ').trim();
}

export const engine = {
  id: `gateway.search:${ENGINE_NAME}`,
  group: 'gateway.search',
  name: ENGINE_NAME,
  displayName: 'Vouch',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: ['what sends email for an agent', 'store vectors for embeddings'],
  }],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      if (typeof query !== 'string' || !query.trim()) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: '搜索词不能为空' },
        };
      }
      try {
        const data = await callTool(ctx, 'vouch_d5c93800_ask', {
          text: query.trim(),
          keep: false,
        });
        const topics = Array.isArray(data?.topics) ? data.topics : [];
        const limit = Number.isInteger(options?.recallLimit) && options.recallLimit > 0
          ? options.recallLimit
          : topics.length;
        const results = [];
        for (const topic of topics.slice(0, limit)) {
          const name = typeof topic?.topic === 'string' ? topic.topic : '';
          if (!name) continue;
          results.push({
            ref: buildRef('api', name),
            text: topicSummary(topic) || name,
          });
        }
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
