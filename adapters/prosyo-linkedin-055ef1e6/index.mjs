const SPECS = [
  { type: 'overview', pattern: /^overview=current$/, tool: 'get_overview' },
  { type: 'campaigns', pattern: /^campaigns=all$/, tool: 'list_campaigns' },
  { type: 'inbox_stats', pattern: /^inbox_stats=current$/, tool: 'get_inbox_stats' },
  { type: 'intent_leads', pattern: /^intent_leads=all$/, tool: 'list_intent_leads' },
  { type: 'prospect_lists', pattern: /^prospect_lists=all$/, tool: 'list_lists' },
  { type: 'workspaces', pattern: /^workspaces=all$/, tool: 'list_workspaces' },
];

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function readText(result) {
  if (!Array.isArray(result?.content)) return '';
  return result.content
    .map((part) => (typeof part?.text === 'string' ? part.text : ''))
    .join('\n');
}

function classifyUpstreamError(result) {
  const detail = readText(result).trim() || '上游未返回错误详情';
  const lower = detail.toLowerCase();
  if (/(unauthor|not authenticated|authentication|oauth|sign[ -]?in|401|invalid token|expired token)/.test(lower)) {
    return fail('OBJECT_AUTH_REQUIRED', `需要登录 Prosyo 并授权访问：${detail}`);
  }
  if (/(not found|404)/.test(lower)) {
    return fail('OBJECT_NOT_FOUND', `上游未找到对象：${detail}`);
  }
  return fail('OBJECT_READ_FAILED', `上游读取失败：${detail}`);
}

function parsePayload(result, tool) {
  let payload = result?.structuredContent;
  if (payload == null) {
    const text = readText(result).trim();
    if (!text) throw fail('OBJECT_READ_FAILED', `${tool} 未返回内容`);
    try {
      payload = JSON.parse(text);
    } catch {
      throw fail('OBJECT_READ_FAILED', `${tool} 返回的内容不是可解析的 JSON`);
    }
  }
  if (payload === null) throw fail('OBJECT_READ_FAILED', `${tool} 返回了空数据`);
  if (Array.isArray(payload)) return { items: payload };
  if (typeof payload !== 'object') return { value: payload };
  return payload;
}

export async function resolve(address, _options, ctx) {
  const spec = SPECS.find((item) => item.pattern.test(address));
  if (!spec) throw fail('OBJECT_INVALID_REF', `未知地址：${address}`);

  let result;
  try {
    result = await ctx.mcp.call(spec.tool, {});
  } catch (error) {
    if (error?.code === 'OBJECT_AUTH_REQUIRED') throw error;
    throw fail('OBJECT_READ_FAILED', `调用 ${spec.tool} 失败：${error?.message ?? String(error)}`);
  }

  if (result?.isError) throw classifyUpstreamError(result);
  return { type: spec.type, data: parsePayload(result, spec.tool) };
}
