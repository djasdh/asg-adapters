const ADAPTER_ID = 'local-seo-data-apple-maps-and-bing-p-3fb74a49';

const MAP_TOOLS = {
  apple: 'apple_maps',
  bing: 'bing_local'
};

const PROFILE_TOOLS = {
  apple: 'apple_business_profile',
  bing: 'bing_business_profile'
};

const PLATFORM_LABELS = {
  apple: 'Apple Maps',
  bing: 'Bing Places'
};

function invalidRef(message = '未知或无效的地址') {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function responseText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  return content
    .filter((item) => item?.type === 'text' && typeof item.text === 'string')
    .map((item) => item.text)
    .join('\n')
    .trim();
}

function toolError(result) {
  const message = responseText(result) || '上游工具返回错误';
  if (/unauthori[sz]ed|forbidden|invalid.{0,20}key|missing.{0,20}key|api key|bearer|401|403/i.test(message)) {
    return Object.assign(new Error('Local SEO Data 要求有效的 API Key'), {
      code: 'OBJECT_AUTH_REQUIRED'
    });
  }
  return new Error(`上游读取失败：${message.slice(0, 300)}`);
}

function unwrapPayload(result) {
  const structured = result?.structuredContent;
  if (structured && typeof structured === 'object') {
    return Array.isArray(structured) ? { items: structured } : structured;
  }

  const text = responseText(result);
  if (!text) throw new Error('上游未返回可解析内容');

  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === 'object') {
      return Array.isArray(parsed) ? { items: parsed } : parsed;
    }
  } catch {
    // 非 JSON 文本按原文保留。
  }

  return { text };
}

async function readTool(ctx, tool, args) {
  const result = await ctx.mcp.call(tool, args);
  if (result?.isError) throw toolError(result);
  return unwrapPayload(result);
}

function parseScopedRef(address, type, allowedKeys) {
  const pattern = new RegExp(`^${type}=(apple|bing)\\?(.+)$`);
  const match = pattern.exec(address);
  if (!match) throw invalidRef();

  const params = new URLSearchParams(match[2]);
  for (const key of params.keys()) {
    if (!allowedKeys.includes(key)) throw invalidRef(`不支持的参数：${key}`);
  }

  return { platform: match[1], params };
}

function requiredParam(params, name) {
  const value = params.get(name)?.trim();
  if (!value) throw invalidRef(`地址缺少参数：${name}`);
  return value;
}

async function resolveMap(address, ctx) {
  const { platform, params } = parseScopedRef(address, 'map', ['keyword', 'location']);
  const keyword = requiredParam(params, 'keyword');
  const location = requiredParam(params, 'location');
  const data = await readTool(ctx, MAP_TOOLS[platform], { keyword, location });
  return { type: 'map', data };
}

async function resolveListing(address, ctx) {
  const { platform, params } = parseScopedRef(address, 'listing', ['query', 'location']);
  const query = requiredParam(params, 'query');
  const location = requiredParam(params, 'location');
  const data = await readTool(ctx, PROFILE_TOOLS[platform], { query, location });
  return { type: 'listing', data };
}

export async function resolve(address, _options, ctx) {
  if (typeof address !== 'string') throw invalidRef();
  if (address.startsWith('map=')) return resolveMap(address, ctx);
  if (address.startsWith('listing=')) return resolveListing(address, ctx);
  throw invalidRef();
}

function buildMapRef(platform, keyword, location) {
  const params = new URLSearchParams({ keyword, location });
  return `map=${platform}?${params.toString()}`;
}

function compactData(data) {
  let text;
  try {
    text = JSON.stringify(data);
  } catch {
    text = String(data);
  }
  return String(text ?? '').replace(/\s+/g, ' ').slice(0, 1900);
}

async function searchPlatform(platform, keyword, location, ctx) {
  const data = await readTool(ctx, MAP_TOOLS[platform], { keyword, location });
  return {
    ref: buildMapRef(platform, keyword, location),
    text: `${PLATFORM_LABELS[platform]} 本地排名（${keyword} / ${location}）：${compactData(data)}`
  };
}

function parseSearchQuery(query) {
  const text = String(query ?? '').trim();
  const match = /^(.+)\s+in\s+(.+)$/i.exec(text);
  if (!match) return null;
  const keyword = match[1].trim();
  const location = match[2].trim();
  return keyword && location ? { keyword, location } : null;
}

function searchFailure(startedAt, message) {
  return {
    ok: false,
    latencyMs: Date.now() - startedAt,
    error: { kind: 'api', message }
  };
}

export const engine = {
  id: `gateway.search:${ADAPTER_ID}`,
  group: 'gateway.search',
  name: ADAPTER_ID,
  displayName: 'Local SEO Data：Apple Maps 与 Bing 本地排名',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['plumber in Denver, CO', 'dentist in Austin, TX']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const startedAt = Date.now();
      if (options?.signal?.aborted) return searchFailure(startedAt, '查询已取消');

      const parsed = parseSearchQuery(query);
      if (!parsed) {
        return searchFailure(startedAt, '查询格式应为“关键词 in 地点”，例如：plumber in Denver, CO');
      }

      const requests = ['apple', 'bing'].map((platform) =>
        searchPlatform(platform, parsed.keyword, parsed.location, ctx)
      );
      const settled = await Promise.allSettled(requests);
      const results = settled
        .filter((item) => item.status === 'fulfilled')
        .map((item) => item.value);

      if (results.length === 0) {
        const reason = settled.find((item) => item.status === 'rejected')?.reason;
        return searchFailure(startedAt, reason?.message || '上游未返回排名数据');
      }

      return { ok: true, latencyMs: Date.now() - startedAt, results };
    }
  }
};
