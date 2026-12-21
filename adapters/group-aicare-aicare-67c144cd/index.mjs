const ADAPTER_ID = 'group-aicare-aicare-67c144cd';

function fail(message, code) {
  throw Object.assign(new Error(message), code ? { code } : {});
}

function classifyError(message) {
  const s = String(message).toLowerCase();
  if (/401|unauthori[sz]ed|api[\s_-]?key|bearer|认证|鉴权/.test(s)) return 'OBJECT_AUTH_REQUIRED';
  if (/403|forbidden|无权限/.test(s)) return 'OBJECT_AUTH_REQUIRED';
  if (/404|not[\s_-]?found|不存在|找不到/.test(s)) return 'OBJECT_NOT_FOUND';
  return undefined;
}

function parseResult(r) {
  if (r && r.isError) {
    const text = (r.content && r.content[0] && r.content[0].text) || '';
    fail(text || '上游工具返回错误', classifyError(text));
  }
  const sc = r && r.structuredContent;
  if (sc && typeof sc === 'object' && !Array.isArray(sc)) return sc;
  const text = r && r.content && r.content[0] && r.content[0].text;
  if (typeof text !== 'string' || !text.trim()) fail('上游返回为空');
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    fail('上游返回无法解析为结构化结果');
  }
  if (!data || typeof data !== 'object') fail('上游返回格式不符合预期');
  return data;
}

const ROUTES = {
  detection: {
    re: /^detection=(\S+)$/,
    tool: 'aicare_get_detection',
    arg: (id) => ({ healthCheckId: id })
  },
  job: {
    re: /^job=(\S+)$/,
    tool: 'aicare_get_job',
    arg: (id) => ({ job_id: id })
  }
};

function matchRoute(address) {
  for (const [type, route] of Object.entries(ROUTES)) {
    const m = route.re.exec(address);
    if (m) return { type, route, id: m[1] };
  }
  return null;
}

export async function resolve(address, { signal, version }, ctx) {
  if (typeof address !== 'string') fail('未知地址', 'OBJECT_INVALID_REF');
  const hit = matchRoute(address);
  if (!hit) fail(`${ADAPTER_ID} 不支持该地址`, 'OBJECT_INVALID_REF');
  const result = await ctx.mcp.call(hit.route.tool, hit.route.arg(hit.id));
  const data = parseResult(result);
  return { type: hit.type, data };
}
