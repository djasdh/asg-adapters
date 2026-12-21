const ADAPTER = 'release-and-data-qa-687fb40a';
const TOOLS = [
  'reconcile_junit',
  'compare_container_indexes',
  'reconcile_base_usdc',
  'compare_tender_notices',
  'compare_musicxml',
];
const TOOL_SET = new Set(TOOLS);
const ID_KEYS = ['tool', 'tool_name', 'toolName', 'name', 'id', 'slug'];
const EXAMPLE_KEYS = ['request', 'result', 'schema', 'json_schema', 'answer'];

function fail(code, message) {
  throw Object.assign(new Error(message), { code });
}

function upstreamError(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  const text = content
    .map((c) => c?.text)
    .filter((t) => typeof t === 'string')
    .join(' ')
    .trim();
  return Object.assign(new Error(text || '上游 get_example 调用失败'), {
    code: 'OBJECT_UPSTREAM_ERROR',
  });
}

function parsePayload(result) {
  if (!result || result.isError) throw upstreamError(result);
  const structured = result.structuredContent;
  if (structured && typeof structured === 'object') return structured;
  const content = Array.isArray(result.content) ? result.content : [];
  const block = content.find((c) => c?.type === 'text' && typeof c.text === 'string');
  if (!block) fail('OBJECT_UPSTREAM_ERROR', '上游响应缺少可解析内容');
  try {
    const parsed = JSON.parse(block.text);
    if (parsed && typeof parsed === 'object') return parsed;
  } catch {
    // 下方统一报错
  }
  fail('OBJECT_UPSTREAM_ERROR', '上游响应不是 JSON 对象');
}

async function callGetExample(ctx, tool) {
  const first = await ctx.mcp.call('get_example', tool ? { tool } : {});
  if (!first?.isError) return parsePayload(first);
  const retryArgs = tool ? {} : { tool: TOOLS[0] };
  const second = await ctx.mcp.call('get_example', retryArgs);
  return parsePayload(second);
}

function exampleToolId(obj) {
  if (!obj || typeof obj !== 'object') return null;
  for (const key of ID_KEYS) {
    const value = obj[key];
    if (typeof value === 'string' && TOOL_SET.has(value)) return value;
  }
  return null;
}

function isExampleLike(obj) {
  return EXAMPLE_KEYS.some((key) => key in obj);
}

function matchSingle(obj, tool) {
  if (!obj || typeof obj !== 'object') return null;
  const id = exampleToolId(obj);
  if (id) return id === tool ? obj : null;
  return isExampleLike(obj) ? obj : null;
}

function findInList(list, tool) {
  const hit = list.find((e) => e && ID_KEYS.some((key) => e[key] === tool));
  if (!hit) fail('OBJECT_NOT_FOUND', '未找到该工具的免费示例');
  return hit;
}

function mappedExample(data, tool) {
  const map = data?.examples;
  if (!map || typeof map !== 'object' || Array.isArray(map)) return null;
  return map[tool] ?? null;
}

function findExample(data, tool) {
  if (Array.isArray(data)) return findInList(data, tool);
  for (const list of [data?.examples, data?.items]) {
    if (Array.isArray(list)) return findInList(list, tool);
  }
  const mapped = mappedExample(data, tool);
  if (mapped) return mapped;
  const single = matchSingle(data?.example ?? data, tool);
  if (single) return single;
  fail('OBJECT_NOT_FOUND', '未找到该工具的免费示例');
}

function pickReview(data) {
  if (!data || typeof data !== 'object') {
    fail('OBJECT_NOT_FOUND', '免费示例响应中没有团队评审信息');
  }
  if (data.team_review) return data.team_review;
  if (data.example?.team_review) return data.example.team_review;
  for (const list of [data.examples, data.items]) {
    if (!Array.isArray(list)) continue;
    const hit = list.find((entry) => entry?.team_review);
    if (hit) return hit.team_review;
  }
  fail('OBJECT_NOT_FOUND', '免费示例响应中没有团队评审信息');
}

async function resolveAnswer(tool, ctx) {
  if (!TOOL_SET.has(tool)) fail('OBJECT_NOT_FOUND', '未知的 QA 工具示例');
  const root = await callGetExample(ctx, tool);
  const data = findExample(root, tool);
  if (root && typeof root === 'object' && root.team_review) {
    return {
      type: 'answer',
      data,
      links: {
        review: { ref: `${ADAPTER}@review=team`, text: '团队评审报价' },
      },
    };
  }
  return { type: 'answer', data };
}

export async function resolve(address, _options, ctx) {
  const match = /^(answer|review)=([a-z0-9_]+)$/.exec(String(address ?? ''));
  if (!match) fail('OBJECT_INVALID_REF', '未知的对象地址');
  const [, type, id] = match;
  if (type === 'answer') return resolveAnswer(id, ctx);
  if (id !== 'team') fail('OBJECT_NOT_FOUND', '未知的团队评审地址');
  const root = await callGetExample(ctx, null);
  return { type: 'review', data: pickReview(root) };
}
