const ADAPTER = 'langbot-6fc75e9f';

const TOOL = Object.freeze({
  simEvents: 'sim_events',
  listBots: 'list_hosted_bots',
  botReport: 'bot_report',
  botTrades: 'hosted_bot_trades'
});

const EVENT_KEYS = ['events', 'items', 'results', 'sim_events'];
const BOT_KEYS = ['bots', 'items', 'results', 'hosted_bots', 'deployments'];
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;

function fail(message, code) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function isObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function oneLine(value) {
  return String(value).replace(/\s+/g, ' ').trim();
}

function textOf(result) {
  if (!Array.isArray(result?.content)) return '';
  return result.content
    .filter(part => part?.type === 'text' && typeof part.text === 'string')
    .map(part => part.text)
    .join('\n');
}

function classify(message = '') {
  const text = String(message || '');
  if (/auth|sign.?in|log.?in|unauthor|forbidden|scope_denied|401|403/i.test(text)) {
    return 'OBJECT_AUTH_REQUIRED';
  }
  if (/not.?found|no such|unknown|404/i.test(text)) return 'OBJECT_NOT_FOUND';
  return 'OBJECT_UPSTREAM';
}

function payload(result) {
  if (result?.isError) throw fail(textOf(result) || '上游返回错误', classify(textOf(result)));
  if (result?.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }
  const text = textOf(result);
  if (!text) throw fail('上游返回空内容', 'OBJECT_UPSTREAM');
  try {
    return JSON.parse(text);
  } catch {
    return {text};
  }
}

async function call(ctx, tool, args) {
  let result;
  try {
    result = await ctx.mcp.call(tool, args);
  } catch (error) {
    throw fail(error?.message || '上游调用失败', classify(error?.message));
  }
  return payload(result);
}

function listFrom(data, keys) {
  if (Array.isArray(data)) return data;
  if (!isObject(data)) return [];
  for (const key of keys) {
    if (Array.isArray(data[key])) return data[key];
  }
  return [];
}

function idValue(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return typeof value === 'string' && value.trim() ? value.trim() : '';
}

function pickId(record, keys) {
  if (!isObject(record)) return '';
  for (const key of keys) {
    const id = idValue(record[key]);
    if (id) return id;
  }
  return '';
}

function eventRecord(item) {
  if (typeof item === 'string') {
    const id = idValue(item);
    return id ? {id} : null;
  }
  return pickId(item, ['event_id', 'eventId', 'id']) ? item : null;
}

function botRecord(item) {
  if (typeof item === 'string') {
    const id = idValue(item);
    return id ? {id} : null;
  }
  return pickId(item, ['bot_id', 'botId', 'id']) ? item : null;
}

function eventId(item) {
  return pickId(item, ['event_id', 'eventId', 'id']);
}

function botId(item) {
  return pickId(item, ['bot_id', 'botId', 'id']);
}

function labelOf(item, id, fields) {
  const title = fields.map(field => item?.[field])
    .find(value => typeof value === 'string' && value.trim());
  return oneLine(title ? `${id} · ${title}` : id);
}

function haystack(item) {
  try {
    return oneLine(JSON.stringify(item)).toLowerCase();
  } catch {
    return oneLine(item).toLowerCase();
  }
}

function queryTokens(query) {
  return [...new Set(String(query ?? '').toLowerCase().split(/\s+/).filter(Boolean))];
}

function matchesQuery(item, tokens) {
  if (!tokens.length) return false;
  const text = haystack(item);
  return tokens.every(token => text.includes(token));
}

function bookResults(data, tokens, limit) {
  return listFrom(data, EVENT_KEYS)
    .map(eventRecord)
    .filter(item => item && matchesQuery(item, tokens))
    .slice(0, limit)
    .map(item => {
      const id = eventId(item);
      return {
        ref: `${ADAPTER}@book=${id}`,
        text: labelOf(item, id, ['title', 'name', 'event_title'])
      };
    });
}

function paperResults(data, tokens, limit) {
  return listFrom(data, BOT_KEYS)
    .map(botRecord)
    .filter(item => item && matchesQuery(item, tokens))
    .slice(0, limit)
    .map(item => {
      const id = botId(item);
      return {
        ref: `${ADAPTER}@paper=${id}`,
        text: labelOf(item, id, ['name', 'bot_name', 'title'])
      };
    });
}

async function readBook(id, ctx) {
  const data = await call(ctx, TOOL.simEvents, {});
  const found = listFrom(data, EVENT_KEYS)
    .map(eventRecord)
    .find(item => item && eventId(item) === id);
  if (!found) throw fail(`未找到已记录订单簿事件：${id}`, 'OBJECT_NOT_FOUND');
  return {type: 'book', data: found};
}

async function readPaper(id, ctx) {
  const report = await call(ctx, TOOL.botReport, {bot_id: id});
  const data = isObject(report)
    ? {...report, bot_id: id}
    : {bot_id: id, report: typeof report === 'string' ? report : JSON.stringify(report)};
  return {
    type: 'paper',
    data,
    links: {
      orders: {
        ref: `${ADAPTER}@order=${id}`,
        text: '该机器人的订单、成交与持仓'
      }
    }
  };
}

async function readOrder(id, ctx) {
  const result = await call(ctx, TOOL.botTrades, {bot_id: id});
  return {
    type: 'order',
    data: {bot_id: id, result},
    links: {
      paper: {
        ref: `${ADAPTER}@paper=${id}`,
        text: '该机器人的只读报告'
      }
    }
  };
}

export async function resolve(address, context, ctx) {
  try {
    const match = /^(book|order|paper)=(.+)$/.exec(String(address ?? ''));
    if (!match) throw fail('未知对象地址', 'OBJECT_INVALID_REF');
    const id = match[2];
    if (!ID_RE.test(id)) throw fail('对象标识格式无效', 'OBJECT_INVALID_REF');
    if (match[1] === 'book') return await readBook(id, ctx);
    if (match[1] === 'order') return await readOrder(id, ctx);
    return await readPaper(id, ctx);
  } catch (error) {
    if (typeof error?.code === 'string') throw error;
    throw fail(error?.message || '读取失败', classify(error?.message));
  }
}

export const engine = {
  id: 'gateway.search:langbot',
  group: 'gateway.search',
  name: 'langbot',
  displayName: 'Langbot 预测市场',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: ['Trump', 'NHL', 'Rangers']
  }],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const startedAt = Date.now();
      const tokens = queryTokens(query);
      const recallLimit = Math.min(Math.max(Number(options?.recallLimit) || 10, 1), 50);
      if (!tokens.length) {
        return {ok: true, latencyMs: Date.now() - startedAt, results: []};
      }
      const settled = await Promise.allSettled([
        call(ctx, TOOL.simEvents, {}).then(data => bookResults(data, tokens, recallLimit)),
        call(ctx, TOOL.listBots, {}).then(data => paperResults(data, tokens, recallLimit))
      ]);
      const results = [];
      const errors = [];
      for (const outcome of settled) {
        if (outcome.status === 'fulfilled') results.push(...outcome.value);
        else errors.push(outcome.reason);
      }
      const limited = results.slice(0, recallLimit);
      if (!limited.length && errors.length) {
        return {
          ok: false,
          latencyMs: Date.now() - startedAt,
          error: {kind: 'api', message: errors[0]?.message || '上游搜索失败'}
        };
      }
      return {ok: true, latencyMs: Date.now() - startedAt, results: limited};
    }
  }
};
