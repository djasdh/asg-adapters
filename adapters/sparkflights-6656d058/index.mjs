const ADAPTER_ID = 'sparkflights-6656d058';
const SOURCE = 'sparkflights_search_deals';
const LIST_KEYS = ['deals', 'results', 'items', 'fares', 'data'];

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function cleanTerm(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function collectText(content) {
  let text = '';
  for (const part of Array.isArray(content) ? content : []) {
    if (part?.type === 'text' && typeof part.text === 'string') {
      text += `${part.text}\n`;
    }
  }
  return text.trim();
}

function parseResponse(response) {
  if (!response || typeof response !== 'object') {
    throw fail('UPSTREAM_ERROR', '上游未返回有效响应');
  }
  if (response.isError) {
    throw fail('UPSTREAM_ERROR', collectText(response.content) || '上游工具执行失败');
  }
  if (response.structuredContent !== undefined && response.structuredContent !== null) {
    return response.structuredContent;
  }
  const text = collectText(response.content);
  if (!text) {
    throw fail('UPSTREAM_ERROR', '上游未返回可解析内容');
  }
  try {
    return JSON.parse(text);
  } catch {
    throw fail('UPSTREAM_ERROR', '上游返回的文本不是 JSON');
  }
}

function findDealList(value, depth = 0) {
  if (depth > 4) return null;
  if (Array.isArray(value)) return value.filter(isRecord);
  if (!isRecord(value)) return null;
  for (const key of LIST_KEYS) {
    if (key in value) {
      const deals = findDealList(value[key], depth + 1);
      if (deals !== null) return deals;
    }
  }
  return null;
}

async function fetchDeals(ctx, signal) {
  signal?.throwIfAborted?.();
  const response = await ctx.mcp.call(SOURCE, {});
  signal?.throwIfAborted?.();
  const deals = findDealList(parseResponse(response));
  if (deals === null) {
    throw fail('UPSTREAM_ERROR', '无法识别上游返回的优惠列表');
  }
  return deals;
}

function decodeTerm(value) {
  try {
    return cleanTerm(decodeURIComponent(value));
  } catch {
    return '';
  }
}

function matchesAll(deal, terms) {
  const text = JSON.stringify(deal).toLowerCase();
  return terms.every((term) => text.includes(term.toLowerCase()));
}

function parseQuery(raw) {
  const cleaned = cleanTerm(raw)
    .replace(/^(?:find\s+)?(?:flight\s+deals?|flights?|fares?)?\s*(?:from\s+)?/i, '')
    .replace(/\s+(?:flight\s+deals?|flights?|fares?)$/i, '')
    .trim();
  if (!cleaned) return [];
  return cleaned
    .split(/\s*(?:~|->|→|\bto\b)\s*/i)
    .map(cleanTerm)
    .filter(Boolean);
}

function compact(deal) {
  const text = JSON.stringify(deal).replace(/[\r\n\u2028\u2029]+/g, ' ');
  return text.length > 500 ? `${text.slice(0, 497)}...` : text;
}

function isAbort(error) {
  return error?.name === 'AbortError' || error?.code === 'ABORT_ERR' || error?.code === 'ABORTED';
}

export async function resolve(address, { signal } = {}, ctx) {
  const match = /^route=([^~]+)~([^~]+)$/.exec(String(address ?? ''));
  if (!match) {
    throw fail('OBJECT_INVALID_REF', '地址格式应为 route=<出发地>~<目的地>');
  }
  const origin = decodeTerm(match[1]);
  const destination = decodeTerm(match[2]);
  if (!origin || !destination) {
    throw fail('OBJECT_INVALID_REF', '出发地和目的地不能为空');
  }
  const deals = await fetchDeals(ctx, signal);
  const fares = deals.filter((deal) => matchesAll(deal, [origin, destination]));
  if (!fares.length) {
    throw fail('OBJECT_NOT_FOUND', 'Sparkflights 当前没有返回匹配该航线的优惠');
  }
  return { type: 'route', data: { origin, destination, fares } };
}

export const engine = {
  id: `gateway.search:${ADAPTER_ID}`,
  group: 'gateway.search',
  name: ADAPTER_ID,
  displayName: 'Sparkflights 航班优惠',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['New York~London', 'JFK~LHR', 'Chicago~Tokyo'],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const terms = parseQuery(query);
        if (terms.length !== 2) {
          return {
            ok: false,
            latencyMs: Date.now() - started,
            error: {
              kind: 'invalid',
              message: '查询需同时包含出发地和目的地，例如 New York~London',
            },
          };
        }
        const deals = await fetchDeals(ctx, options?.signal);
        options?.signal?.throwIfAborted?.();
        const matched = deals.filter((deal) => matchesAll(deal, terms));
        if (!matched.length) {
          return { ok: true, latencyMs: Date.now() - started, results: [] };
        }
        const ref = `${ADAPTER_ID}@route=${encodeURIComponent(terms[0])}~${encodeURIComponent(terms[1])}`;
        const text = cleanTerm(
          `${terms[0]} → ${terms[1]}：找到 ${matched.length} 条优惠；首条 ${compact(matched[0])}`,
        );
        return { ok: true, latencyMs: Date.now() - started, results: [{ ref, text }] };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: {
            kind: isAbort(error) ? 'cancelled' : 'api',
            message: error instanceof Error ? error.message : String(error),
          },
        };
      }
    },
  },
};
