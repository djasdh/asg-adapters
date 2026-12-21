const SPECS = {
  guideline: {
    re: /^guideline=(thunderstorm|fireworks|separation|crate_night)$/,
    tool: 'get_pet_calm_guidelines',
    args: (m) => ({ scenario: m[1] }),
  },
  fireworks_watch: {
    re: /^fireworks_watch=(US|UK|AU)$/,
    tool: 'get_fireworks_calendar_watch',
    args: (m) => ({ country: m[1] }),
  },
  acoustic_status: {
    re: /^acoustic_status=current$/,
    tool: 'get_acoustic_lab_status',
    args: () => ({}),
  },
};

function invalidRef(message) {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function textOf(result) {
  const parts = Array.isArray(result?.content) ? result.content : [];
  return parts
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
}

function extractData(result) {
  if (result?.isError) {
    const detail = textOf(result) || '上游工具返回错误';
    throw Object.assign(new Error(detail), { code: 'UPSTREAM_ERROR' });
  }
  const structured = result?.structuredContent;
  if (structured && typeof structured === 'object') {
    return Array.isArray(structured) ? { items: structured } : structured;
  }
  const text = textOf(result);
  if (!text) throw new Error('上游未返回可解析内容');
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === 'object') {
      return Array.isArray(parsed) ? { items: parsed } : parsed;
    }
  } catch {
    // 上游可能直接返回文本指南，原样保留为 text 字段。
  }
  return { text };
}

export async function resolve(address, _options, ctx) {
  const type = String(address).split('=', 1)[0];
  const spec = SPECS[type];
  const match = spec?.re.exec(address);
  if (!match) throw invalidRef('未知或不支持的对象地址');

  const result = await ctx.mcp.call(spec.tool, spec.args(match));
  const data = extractData(result);
  if (!data || typeof data !== 'object') throw new Error('上游响应不是对象');
  return { type, data };
}
