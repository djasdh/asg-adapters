const ADAPTER_ID = 'merchgraph-421508d7';
const LISTING_PATTERN = /^listing=(.+)$/s;
const PRICE_PATTERN = /^price=(\d+)\/(\d+)\/([A-Z]{2})$/;

function invalidRef(message) {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function decodeTitle(encoded) {
  let title;
  try {
    title = decodeURIComponent(encoded);
  } catch {
    throw invalidRef('商品标题的 URL 编码无效');
  }
  if (!title.trim()) {
    throw invalidRef('商品标题不能为空');
  }
  return title;
}

function parseAddress(address) {
  if (typeof address !== 'string') {
    throw invalidRef('地址必须是字符串');
  }

  const listing = LISTING_PATTERN.exec(address);
  if (listing) {
    return { type: 'listing', title: decodeTitle(listing[1]) };
  }

  const price = PRICE_PATTERN.exec(address);
  if (price) {
    return {
      type: 'price',
      args: {
        price_jpy: Number(price[1]),
        weight_g: Number(price[2]),
        dest_country: price[3],
      },
    };
  }

  throw invalidRef(`未知地址：${address}`);
}

function upstreamMessage(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  const text = content
    .filter((part) => part && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
  return text || '上游未返回错误说明';
}

function readPayload(result) {
  if (!result) {
    throw Object.assign(new Error('Merchgraph 未返回结果'), {
      code: 'OBJECT_UPSTREAM_ERROR',
    });
  }
  if (result.isError) {
    throw Object.assign(new Error(`Merchgraph 读取失败：${upstreamMessage(result)}`), {
      code: 'OBJECT_UPSTREAM_ERROR',
    });
  }
  if (result.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }

  const content = Array.isArray(result.content) ? result.content : [];
  const text = content
    .filter((part) => part && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
  if (!text) {
    throw Object.assign(new Error('Merchgraph 返回了空内容'), {
      code: 'OBJECT_UPSTREAM_ERROR',
    });
  }

  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

export async function resolve(address, options, ctx) {
  const request = parseAddress(address);

  if (request.type === 'listing') {
    const upstream = await ctx.mcp.call('merchgraph_resolve_listing', {
      title: request.title,
    });
    return { type: 'listing', data: readPayload(upstream) };
  }

  const upstream = await ctx.mcp.call('merchgraph_estimate_landed_cost', request.args);
  return { type: 'price', data: readPayload(upstream) };
}

export const meta = {
  adapterId: ADAPTER_ID,
};
