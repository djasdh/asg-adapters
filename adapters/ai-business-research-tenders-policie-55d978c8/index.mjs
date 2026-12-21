const TOOL_BY_TYPE = Object.freeze({
  tender: 'phonic_lily/tender-bid-qualifier',
  policy: 'phonic_lily/policy-change-explainer',
  datasheet: 'phonic_lily/datasheet-to-specs',
  job: 'phonic_lily/job-posting-tech-signals',
  podcast: 'phonic_lily/podcast-youtube-sponsor-finder',
});

function invalidRef(message = '未知地址') {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function parseAddress(address) {
  const match = /^([a-z]+)=(.+)$/.exec(address);
  const type = match?.[1];
  const tool = type && TOOL_BY_TYPE[type];
  if (!tool) throw invalidRef();

  let source;
  try {
    source = new URL(decodeURIComponent(match[2]));
  } catch {
    throw invalidRef('地址中的来源 URL 无效');
  }
  if (source.protocol !== 'https:' && source.protocol !== 'http:') {
    throw invalidRef('来源 URL 仅支持 http 或 https');
  }
  return { type, tool, url: source.href };
}

function readObject(response) {
  const structured = response?.structuredContent;
  if (structured && typeof structured === 'object' && !Array.isArray(structured)) {
    return structured;
  }

  const text = response?.content?.find?.((item) => item?.type === 'text')?.text;
  if (typeof text !== 'string') {
    throw new Error('上游未返回可解析的 JSON 对象');
  }

  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('上游文本内容不是有效 JSON');
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('上游响应不是 JSON 对象');
  }
  return data;
}

export async function resolve(address, _options, ctx) {
  const target = parseAddress(address);
  const response = await ctx.mcp.call(target.tool, { url: target.url });
  if (response?.isError) {
    throw Object.assign(new Error('上游工具调用失败'), { code: 'OBJECT_UPSTREAM_ERROR' });
  }
  return { type: target.type, data: readObject(response) };
}
