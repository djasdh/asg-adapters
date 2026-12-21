const ADAPTER_ID = 'cn-pianam-12306-train-9b083a56';
const DEFAULT_LIMIT = 20;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ADDRESS_RE = /^ticket=(.+)$/;

function objectError(message, code) {
  return Object.assign(new Error(message), { code });
}

function refError(message) {
  return objectError(message, 'OBJECT_INVALID_REF');
}

function upstreamError(message) {
  return objectError(message, 'UPSTREAM_ERROR');
}

function decodePart(value) {
  try {
    return decodeURIComponent(value.trim());
  } catch {
    return value.trim();
  }
}

function textContent(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  return content
    .filter(item => item && item.type === 'text' && typeof item.text === 'string')
    .map(item => item.text)
    .join('\n')
    .trim();
}

function parseText(result) {
  const text = textContent(result);
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function resultError(result) {
  if (!result?.isError) return null;
  return textContent(result) || '12306 查询失败';
}

function dataError(data) {
  if (!data || typeof data !== 'object') return '12306 返回格式异常';
  if (typeof data.error === 'string' && data.error) return data.error;
  if (!Array.isArray(data.车次)) return '12306 返回缺少车次列表';
  return null;
}

function unwrapResult(result) {
  const toolError = resultError(result);
  if (toolError) throw upstreamError(toolError);
  const data = result?.structuredContent ?? parseText(result);
  const malformed = dataError(data);
  if (malformed) throw upstreamError(malformed);
  return data;
}

async function queryTickets(ctx, fromCity, toCity, date, signal) {
  if (signal?.aborted) {
    throw Object.assign(new Error('请求已取消'), { name: 'AbortError' });
  }
  const result = await ctx.mcp.call('ticket_query', {
    from_city: fromCity,
    to_city: toCity,
    date: date || ''
  });
  return unwrapResult(result);
}

function requireParts(values) {
  if (values.some(value => !value)) {
    throw refError('余票地址参数不完整');
  }
}

function validateTicketDate(dateRaw) {
  if (dateRaw === 'next') return;
  if (!DATE_RE.test(dateRaw)) {
    throw refError('余票日期必须为 YYYY-MM-DD 或 next');
  }
}

function parseTicketAddress(address) {
  const match = ADDRESS_RE.exec(address);
  if (!match) {
    throw refError('未知地址，应为 ticket=<出发站>,<到达站>,<日期>,<车次>');
  }
  const parts = match[1].split(',');
  if (parts.length !== 4) {
    throw refError('余票地址应包含出发站、到达站、日期和车次');
  }
  const [fromCity, toCity, dateRaw, trainNo] = parts.map(decodePart);
  requireParts([fromCity, toCity, trainNo]);
  validateTicketDate(dateRaw);
  return { fromCity, toCity, dateRaw, trainNo };
}

function pickTicket(data, fromCity, toCity, trainNo) {
  const train = data.车次.find(item => item && item.车次 === trainNo);
  if (!train) {
    throw objectError(`未找到车次 ${trainNo} 的余票记录`, 'OBJECT_NOT_FOUND');
  }
  return {
    日期: data.日期,
    出发: data.出发 || fromCity,
    到达: data.到达 || toCity,
    车次: train.车次,
    出发站: train.出发站,
    到达站: train.到达站,
    出发时间: train.出发时间,
    到达时间: train.到达时间,
    历时: train.历时,
    余票: train.余票 ?? {}
  };
}

export async function resolve(address, context, ctx) {
  const { fromCity, toCity, dateRaw, trainNo } = parseTicketAddress(address);
  const date = dateRaw === 'next' ? '' : dateRaw;
  const data = await queryTickets(ctx, fromCity, toCity, date, context?.signal);
  return { type: 'ticket', data: pickTicket(data, fromCity, toCity, trainNo) };
}

function normalizeLimit(value) {
  if (Number.isInteger(value) && value > 0) return value;
  return DEFAULT_LIMIT;
}

function parseSearchQuery(raw) {
  if (typeof raw !== 'string') {
    throw new Error('查询必须为字符串');
  }
  const parts = raw.trim().split(/\s+/).filter(Boolean);
  if (parts.length < 2 || parts.length > 3) {
    throw new Error('查询格式应为：出发站 到达站 [YYYY-MM-DD]');
  }
  const [fromCity, toCity, date] = parts;
  if (date && !DATE_RE.test(date)) {
    throw new Error('日期格式应为 YYYY-MM-DD');
  }
  return { fromCity, toCity, date: date || '' };
}

function formatCandidate(data, train) {
  const seats = Object.entries(train.余票 ?? {})
    .filter(([, value]) => value != null && value !== '')
    .map(([label, value]) => `${label}:${value}`)
    .join(' ');
  const route = `${train.车次} ${train.出发站} ${train.出发时间} → ${train.到达站} ${train.到达时间}，历时 ${train.历时}`;
  const dateText = data.日期 ? `，日期 ${data.日期}` : '';
  return seats ? `${route}${dateText}，余票 ${seats}` : `${route}${dateText}`;
}

function makeTicketRef(data, fromCity, toCity, date, trainNo) {
  const from = data.出发 || fromCity;
  const to = data.到达 || toCity;
  const day = data.日期 || date || 'next';
  return `${ADAPTER_ID}@ticket=${from},${to},${day},${trainNo}`;
}

export const engine = {
  id: `gateway.search:${ADAPTER_ID}`,
  group: 'gateway.search',
  name: ADAPTER_ID,
  displayName: '12306 火车票余票',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['北京南 上海虹桥', '上海虹桥 北京南']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        if (options?.signal?.aborted) {
          throw new Error('请求已取消');
        }
        const { fromCity, toCity, date } = parseSearchQuery(query);
        const data = await queryTickets(ctx, fromCity, toCity, date, options?.signal);
        const limit = normalizeLimit(options?.recallLimit);
        const results = data.车次
          .filter(train => train && typeof train.车次 === 'string' && train.车次)
          .slice(0, limit)
          .map(train => ({
            ref: makeTicketRef(data, fromCity, toCity, date, train.车次),
            text: formatCandidate(data, train)
          }));
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (err) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: err?.message || '12306 查询失败' }
        };
      }
    }
  }
};
