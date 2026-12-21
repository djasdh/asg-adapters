const ROUTES = new Map([
  ['hot_topics=current', { type: 'hot_topics', tool: 'myhot_get_hot_topics' }],
  ['latest_news=current', { type: 'latest_news', tool: 'myhot_get_latest' }],
  ['briefing=daily', { type: 'briefing', tool: 'myhot_get_daily' }],
  ['briefing=weekly', { type: 'briefing', tool: 'myhot_get_weekly' }],
  ['briefing=monthly', { type: 'briefing', tool: 'myhot_get_monthly' }],
  ['gallery=current', { type: 'gallery', tool: 'myhot_get_pictures' }]
]);

function invalidRef() {
  return Object.assign(new Error('未知地址'), { code: 'OBJECT_INVALID_REF' });
}

function readPayload(result) {
  if (!result || result.isError) throw new Error('上游工具返回错误');
  let data = result.structuredContent;
  if (data == null && Array.isArray(result.content)) {
    const text = result.content.find(
      (item) => item?.type === 'text' && typeof item.text === 'string'
    )?.text;
    if (text != null) {
      try {
        data = JSON.parse(text);
      } catch {
        throw new Error('上游响应不是合法 JSON');
      }
    }
  }
  if (data == null || typeof data !== 'object') {
    throw new Error('上游响应缺少数据');
  }
  return data;
}

export async function resolve(address, _options, ctx) {
  const route = ROUTES.get(address);
  if (!route) throw invalidRef();
  const result = await ctx.mcp.call(route.tool, {});
  const data = readPayload(result);
  return {
    type: route.type,
    data: Array.isArray(data) ? { items: data } : data
  };
}
