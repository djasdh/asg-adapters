const ADAPTER_ID = 'web-search-eval-d43c3e7e';

function invalidRef() {
  return Object.assign(new Error('未知或无效的地址'), { code: 'OBJECT_INVALID_REF' });
}

function upstreamError(result) {
  const detail = Array.isArray(result?.content)
    ? result.content.map((item) => item?.text).filter(Boolean).join('\n')
    : '';
  return new Error(detail ? `上游读取失败：${detail}` : '上游读取失败');
}

function readContent(result, extra) {
  if (!result || result.isError) throw upstreamError(result);
  if (typeof result.structuredContent === 'object' && result.structuredContent !== null) {
    return { ...extra, ...result.structuredContent };
  }
  const text = Array.isArray(result.content)
    ? result.content.map((item) => item?.text).filter(Boolean).join('\n').trim()
    : '';
  if (!text) throw new Error('上游返回为空');
  return { ...extra, content: text };
}

export async function resolve(address, _options, ctx) {
  const match = /^(scorecard|overall_report|methodology)=(.+)$/.exec(address);
  if (!match) throw invalidRef();

  const [, type, value] = match;
  if (type === 'scorecard') {
    if (!['overall', 'gtm', 'insurance', 'finance'].includes(value)) throw invalidRef();
    const result = await ctx.mcp.call('get_scorecard', { use_case: value });
    return { type, data: readContent(result, { use_case: value }) };
  }

  if (value !== 'latest') throw invalidRef();
  const tool = type === 'overall_report' ? 'get_overall_results' : 'get_methodology';
  const result = await ctx.mcp.call(tool, {});
  return { type, data: readContent(result, {}) };
}
