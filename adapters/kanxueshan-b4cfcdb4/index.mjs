const ADAPTER_ID = 'kanxueshan-b4cfcdb4';
const SEARCH_SOURCE = 'kanxueshan_search_peak';
const FORECAST_SOURCE = 'kanxueshan_forecast_peak';
const PEAK_LINE = /^🏔️\s+(.+?)\s+([\d.]+)m\s+观景点：(.*)$/;

function invalidRef(message) {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function toolText(result) {
  if (!result) throw new Error('上游未返回结果');
  const content = Array.isArray(result.content) ? result.content : [];
  const block = content.find(
    (item) => item?.type === 'text' && typeof item.text === 'string' && item.text.trim()
  );
  if (result.isError) throw new Error(block?.text?.trim() || '上游工具调用失败');
  if (!block) throw new Error('上游未返回文本内容');
  return block.text.trim();
}

function parsePeaks(text) {
  if (text.includes('未找到')) return [];
  const peaks = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim().replace(/\s+/g, ' ');
    const match = PEAK_LINE.exec(line);
    if (!match || !match[1].trim()) continue;
    peaks.push({ name: match[1].trim(), text: line });
  }
  if (peaks.length === 0) throw new Error('无法解析上游搜索结果');
  return peaks;
}

export const engine = {
  id: `gateway.search:${ADAPTER_ID}`,
  group: 'gateway.search',
  name: 'kanxueshan',
  displayName: '看雪山',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['贡嘎山', '卡瓦格博', '四姑娘山']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const q = typeof query === 'string' ? query.trim() : '';
        if (!q) {
          return {
            ok: false,
            latencyMs: 0,
            error: { kind: 'invalid', message: '查询词不能为空' }
          };
        }
        const result = await ctx.mcp.call(SEARCH_SOURCE, { name: q });
        const all = parsePeaks(toolText(result));
        const limit =
          Number.isInteger(options?.recallLimit) && options.recallLimit > 0
            ? options.recallLimit
            : all.length;
        const results = all.slice(0, limit).map((peak) => ({
          ref: `${ADAPTER_ID}@peak=${encodeURIComponent(peak.name)}`,
          text: peak.text
        }));
        return { ok: true, latencyMs: Math.max(0, Date.now() - started), results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Math.max(0, Date.now() - started),
          error: { kind: 'api', message: error?.message || '搜索失败' }
        };
      }
    }
  }
};

export async function resolve(address, _options, ctx) {
  const match = /^peak=(.+)$/.exec(typeof address === 'string' ? address.trim() : '');
  if (!match) throw invalidRef('未知的山峰地址');
  let peak;
  try {
    peak = decodeURIComponent(match[1]).trim();
  } catch {
    throw invalidRef('山峰地址编码无效');
  }
  if (!peak) throw invalidRef('缺少山峰名');

  const result = await ctx.mcp.call(FORECAST_SOURCE, { peak });
  const forecast = toolText(result);
  return { type: 'peak', data: { peak, forecast } };
}
