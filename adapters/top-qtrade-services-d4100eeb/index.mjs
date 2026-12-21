const ADAPTER_ID = 'top-qtrade-services-d4100eeb';
const SERVICE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

const SCHEMA_KEYS = [
  'schema',
  'requestSchema',
  'inputSchema',
  'request',
  'input',
  'parameters',
  'fields',
  'required',
  'properties',
  'example',
  'exampleBody',
  'exampleInput',
  'examples',
  'help'
];

const CRYPTO_KEYS = [
  'name',
  'description',
  'tags',
  'category',
  'domain',
  'agentId',
  'referencePriceUsd',
  'priceUsd',
  'price',
  'endpoint',
  'listingStatus',
  'listingStatusAtVerification',
  'status'
];

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

function oneLine(value, limit = 400) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, limit);
}

function textOf(result) {
  if (!result || !Array.isArray(result.content)) return '';
  return result.content
    .filter(item => item && item.type === 'text' && typeof item.text === 'string')
    .map(item => item.text)
    .join('\n')
    .trim();
}

function payloadOf(result) {
  if (!result) throw new Error('上游未返回结果');
  if (result.isError) {
    throw new Error(textOf(result) || '上游工具返回错误');
  }
  if (result.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }
  const text = textOf(result);
  if (!text) throw new Error('上游返回内容为空');
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('上游返回内容不是合法 JSON');
  }
}

function extractList(value, depth = 0) {
  if (Array.isArray(value)) return value;
  if (!isRecord(value) || depth > 2) return [];

  for (const key of ['services', 'items', 'results', 'tools']) {
    if (Array.isArray(value[key])) return value[key];
  }
  for (const key of ['result', 'data']) {
    const found = extractList(value[key], depth + 1);
    if (found.length) return found;
  }
  if (depth === 0) {
    const values = Object.values(value);
    if (values.length && values.every(isRecord)) {
      return Object.entries(value).map(([id, item]) => ({ id, ...item }));
    }
  }
  return [];
}

function unwrapService(value, depth = 0) {
  if (!isRecord(value) || depth > 2) return value;
  for (const key of ['service', 'result', 'data', 'item']) {
    if (isRecord(value[key])) return unwrapService(value[key], depth + 1);
  }
  return value;
}

function isServiceRecord(item) {
  return isRecord(item) && typeof item.id === 'string' && SERVICE_ID.test(item.id);
}

async function listServices(ctx) {
  let result;
  try {
    result = await ctx.mcp.call('qtrade_list_services', {});
  } catch (error) {
    throw new Error(`服务目录调用失败: ${errorMessage(error)}`);
  }
  const payload = payloadOf(result);
  const services = extractList(payload).filter(isServiceRecord);
  if (!services.length) throw new Error('上游服务目录为空或格式无法识别');
  return services;
}

async function describeService(id, ctx) {
  let result;
  try {
    result = await ctx.mcp.call('qtrade_describe_service', { id });
  } catch (error) {
    throw new Error(`服务详情调用失败: ${errorMessage(error)}`);
  }
  if (result && result.isError) {
    const message = textOf(result) || '上游工具返回错误';
    const error = new Error(`无法读取服务 ${id}: ${message}`);
    if (/not.?found|unknown|no such|invalid|不存在|未找到/i.test(message)) {
      error.code = 'OBJECT_NOT_FOUND';
    }
    throw error;
  }
  const document = unwrapService(payloadOf(result));
  if (!isRecord(document)) throw new Error('上游服务详情格式无法识别');
  if (document.id !== undefined && String(document.id).toLowerCase() !== id.toLowerCase()) {
    throw new Error('上游返回了其他服务的详情');
  }
  return { ...document, id: typeof document.id === 'string' ? document.id : id };
}

function searchableText(service) {
  const tags = Array.isArray(service.tags) ? service.tags : [];
  return [
    service.id,
    service.name,
    service.description,
    service.category,
    service.domain,
    service.agentId,
    ...tags
  ]
    .filter(value => typeof value === 'string')
    .join(' ')
    .toLowerCase();
}

function queryTerms(query) {
  return [...new Set(String(query ?? '').toLowerCase().split(/\s+/).filter(Boolean))];
}

function scoreService(service, terms) {
  const haystack = searchableText(service);
  let matchedTerms = 0;
  let occurrences = 0;
  for (const term of terms) {
    let position = haystack.indexOf(term);
    if (position < 0) continue;
    matchedTerms += 1;
    while (position >= 0) {
      occurrences += 1;
      position = haystack.indexOf(term, position + term.length);
    }
  }
  return matchedTerms === 0 ? 0 : matchedTerms * 100 + occurrences;
}

function recallLimit(value) {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed)) return 10;
  return Math.min(50, Math.max(1, parsed));
}

function candidateOf(service) {
  const title = oneLine(service.name || service.id, 160);
  const description = oneLine(service.description || '', 300);
  return {
    ref: `${ADAPTER_ID}@api=${service.id}`,
    text: `[${service.id}] ${title}${description ? `: ${description}` : ''}`
  };
}

function schemaObject(document, id) {
  const output = { id };
  let found = false;
  for (const key of SCHEMA_KEYS) {
    if (document[key] !== undefined) {
      output[key] = document[key];
      found = true;
    }
  }
  if (!found) {
    for (const key of ['name', 'description', 'endpoint', 'exampleBody']) {
      if (document[key] !== undefined) output[key] = document[key];
    }
    output.document = document;
  }
  return output;
}

function cryptoObject(document, id) {
  const output = { id };
  for (const key of CRYPTO_KEYS) {
    if (document[key] !== undefined) output[key] = document[key];
  }
  if (Object.keys(output).length === 1) output.document = document;
  return output;
}

function linksFor(type, id) {
  const api = { ref: `${ADAPTER_ID}@api=${id}`, text: '查看接口完整说明' };
  const schema = { ref: `${ADAPTER_ID}@schema=${id}`, text: '查看请求结构与示例' };
  if (type === 'api') return { schema };
  if (type === 'crypto') return { api, schema };
  return { api };
}

export const engine = {
  id: `gateway.search:${ADAPTER_ID}`,
  group: 'gateway.search',
  name: ADAPTER_ID,
  displayName: 'QTrade 服务目录',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['BTC funding rate', 'DeFi protocol health', 'preflight risk']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        if (options?.signal?.aborted) throw new Error('搜索已取消');
        const terms = queryTerms(query);
        if (!terms.length) throw new Error('查询不能为空');
        const services = await listServices(ctx);
        if (options?.signal?.aborted) throw new Error('搜索已取消');
        const results = services
          .map(service => ({ service, score: scoreService(service, terms) }))
          .filter(item => item.score > 0)
          .sort((left, right) => right.score - left.score || left.service.id.localeCompare(right.service.id))
          .slice(0, recallLimit(options?.recallLimit))
          .map(item => candidateOf(item.service));
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: oneLine(errorMessage(error), 300) }
        };
      }
    }
  }
};

export async function resolve(address, { signal, version }, ctx) {
  if (signal?.aborted) throw new Error('读取已取消');
  const match = /^(api|crypto|schema)=([^=\s]+)$/.exec(address);
  if (!match || !SERVICE_ID.test(match[2])) {
    throw Object.assign(new Error('未知地址'), { code: 'OBJECT_INVALID_REF' });
  }
  const type = match[1];
  const id = match[2];
  const document = await describeService(id, ctx);
  const data = type === 'api'
    ? document
    : type === 'schema'
      ? schemaObject(document, document.id)
      : cryptoObject(document, document.id);
  return { type, data, links: linksFor(type, id) };
}
