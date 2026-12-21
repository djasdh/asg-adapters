const ADAPTER_ID = 'finquest-korea-stock-kospi-kosdaq-da-1041f964';
const SOURCES = Object.freeze({
  company: 'finquest_korea_company',
  price: 'finquest_korea_price',
  search: 'finquest_korea_search'
});
const CODE_KEYS = ['code', 'stock_code', 'stockCode', 'ticker', 'symbol', '종목코드'];
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

function invalidRef() {
  return Object.assign(new Error('未知地址；支持 stock=<6位股票代码> 或 price=<6位股票代码>'), {
    code: 'OBJECT_INVALID_REF'
  });
}

function contentText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  return content
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join(' ');
}

function upstreamError(result) {
  const message = contentText(result) || '上游工具返回错误';
  let code = 'OBJECT_UPSTREAM_ERROR';
  if (/401|403|unauthori[sz]ed|forbidden|auth/i.test(message)) {
    code = 'OBJECT_AUTH_REQUIRED';
  } else if (/not found|없는|찾을 수 없/i.test(message)) {
    code = 'OBJECT_NOT_FOUND';
  }
  return Object.assign(new Error(message), { code });
}

function decode(result) {
  if (result?.isError) throw upstreamError(result);
  const structured = result?.structuredContent;
  if (structured !== undefined && structured !== null) return structured;
  const text = contentText(result);
  if (!text) {
    throw Object.assign(new Error('上游返回空响应'), { code: 'OBJECT_UPSTREAM_ERROR' });
  }
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

async function readObject(source, args, ctx) {
  const result = await ctx.mcp.call(source, args);
  const data = decode(result);
  if (!isRecord(data)) {
    throw Object.assign(new Error('上游响应不是对象'), { code: 'OBJECT_UPSTREAM_ERROR' });
  }
  return data;
}

function firstRows(root) {
  const queue = [root];
  for (const node of queue) {
    if (Array.isArray(node) && node.some(isRecord)) return node;
    if (isRecord(node) && queue.length < 64) queue.push(...Object.values(node));
  }
  return [];
}

function rowsFrom(payload) {
  for (const key of ['results', 'items', 'stocks', 'companies', 'data']) {
    const value = payload?.[key];
    if (Array.isArray(value) && value.some(isRecord)) return value;
    if (isRecord(value) && Array.isArray(value.items) && value.items.some(isRecord)) {
      return value.items;
    }
  }
  return firstRows(payload);
}

function stockCode(row) {
  if (!isRecord(row)) return null;
  for (const key of CODE_KEYS) {
    const match = /^(\d{6})(?:\.(?:KS|KQ))?$/i.exec(String(row[key] ?? '').trim());
    if (match) return match[1];
  }
  return null;
}

function compact(row) {
  return JSON.stringify(row).replace(/\s+/g, ' ').trim();
}

function toResults(rows, limit) {
  const results = [];
  const seen = new Set();
  for (const row of rows) {
    if (results.length >= limit) break;
    const code = stockCode(row);
    if (!code || seen.has(code)) continue;
    seen.add(code);
    results.push({
      ref: `${ADAPTER_ID}@stock=${code}`,
      text: compact(row)
    });
  }
  return results;
}

function limitOf(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 20;
  return Math.max(1, Math.min(50, Math.floor(number)));
}

function throwIfAborted(signal) {
  if (signal?.aborted) throw new Error('请求已取消');
}

function messageOf(error) {
  return error instanceof Error ? error.message : '上游搜索失败';
}

async function runSearch(query, options, ctx) {
  throwIfAborted(options?.signal);
  const result = await ctx.mcp.call(SOURCES.search, { query });
  throwIfAborted(options?.signal);
  return rowsFrom(decode(result));
}

export async function resolve(address, { signal } = {}, ctx) {
  if (signal?.aborted) throw new Error('请求已取消');
  const stock = /^stock=(\d{6})$/.exec(address);
  if (stock) {
    return {
      type: 'stock',
      data: await readObject(SOURCES.company, { code: stock[1] }, ctx)
    };
  }
  const price = /^price=(\d{6})$/.exec(address);
  if (price) {
    return {
      type: 'price',
      data: await readObject(SOURCES.price, { code: price[1] }, ctx)
    };
  }
  throw invalidRef();
}

export const engine = {
  id: `gateway.search:${ADAPTER_ID}`,
  group: 'gateway.search',
  name: 'finquest_korea_stock',
  displayName: 'FinQuest 韩国股票',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['삼성전자', 'SK하이닉스']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const rows = await runSearch(query, options, ctx);
        return {
          ok: true,
          latencyMs: Date.now() - started,
          results: toResults(rows, limitOf(options?.recallLimit))
        };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: messageOf(error) }
        };
      }
    }
  }
};
