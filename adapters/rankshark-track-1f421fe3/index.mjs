const ADAPTER_ID = 'rankshark-track-1f421fe3';
const TOOLS = {
  campaign: 'rankshark_track_list_campaigns',
  client: 'rankshark_track_list_clients'
};
const LIST_KEYS = ['campaigns', 'clients', 'items', 'results', 'records'];
const ID_KEYS = ['id', 'campaignId', 'campaign_id', 'clientId', 'client_id', 'uuid'];

function fail(message, code) {
  return Object.assign(new Error(message), code ? { code } : {});
}

function responseData(response) {
  if (response?.isError) {
    const text = response.content?.find((part) => part?.type === 'text')?.text;
    throw new Error(text || '上游工具返回错误');
  }
  if (response?.structuredContent !== undefined) return response.structuredContent;
  const text = response?.content?.find((part) => part?.type === 'text')?.text;
  if (typeof text !== 'string') throw new Error('上游响应缺少结构化内容');
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('上游响应不是可解析的 JSON');
  }
}

function asRecords(payload) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') throw new Error('上游列表响应格式无法识别');
  for (const key of LIST_KEYS) {
    if (Array.isArray(payload[key])) return payload[key];
  }
  if (payload.data !== undefined) return asRecords(payload.data);
  throw new Error('上游列表响应中未找到记录数组');
}

function recordId(record) {
  if (!record || typeof record !== 'object') return undefined;
  for (const key of ID_KEYS) {
    const value = record[key];
    if (typeof value === 'string' && value.length > 0) return value;
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  }
  return undefined;
}

function makeRef(type, id) {
  return `${ADAPTER_ID}@${type}=${encodeURIComponent(id)}`;
}

function parseAddress(address) {
  const match = /^(campaign|client)=(.+)$/.exec(address);
  if (!match) throw fail('未知的对象地址', 'OBJECT_INVALID_REF');
  let id;
  try {
    id = decodeURIComponent(match[2]);
  } catch {
    throw fail('对象地址编码无效', 'OBJECT_INVALID_REF');
  }
  if (!id) throw fail('对象 ID 不能为空', 'OBJECT_INVALID_REF');
  return { type: match[1], id };
}

async function loadRecords(type, ctx) {
  const response = await ctx.mcp.call(TOOLS[type], {});
  return asRecords(responseData(response));
}

function findRecord(records, id) {
  return records.find((record) => recordId(record) === id);
}

export async function resolve(address, { signal, version }, ctx) {
  const { type, id } = parseAddress(address);
  const records = await loadRecords(type, ctx);
  if (signal?.aborted) throw new Error('请求已取消');
  const record = findRecord(records, id);
  if (!record) throw fail(`未找到 ${type}：${id}`, 'OBJECT_NOT_FOUND');
  return { type, data: record };
}

function queryTokens(query) {
  const tokens = String(query).toLowerCase().split(/\s+/).filter(Boolean);
  return [...new Set(tokens)].slice(0, 8);
}

function scoreRecord(record, tokens) {
  const haystack = JSON.stringify(record).toLowerCase();
  return tokens.reduce((score, token) => score + (haystack.includes(token) ? 1 : 0), 0);
}

function summarize(type, id, record) {
  let body = JSON.stringify(record);
  if (body.length > 360) body = `${body.slice(0, 357)}...`;
  return `${type} ${id}: ${body}`.replace(/\s+/g, ' ');
}

function buildResults(rows, tokens, limit) {
  const matches = [];
  for (const { type, record } of rows) {
    const id = recordId(record);
    const score = scoreRecord(record, tokens);
    if (id && score > 0) matches.push({ type, id, record, score });
  }
  matches.sort((a, b) => b.score - a.score);
  return matches.slice(0, limit).map(({ type, id, record }) => ({
    ref: makeRef(type, id),
    text: summarize(type, id, record)
  }));
}

function searchLimit(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 1) return 10;
  return Math.min(Math.floor(number), 50);
}

export const engine = {
  id: 'gateway.search:rankshark-track-1f421fe3',
  group: 'gateway.search',
  name: 'rankshark-track-1f421fe3',
  displayName: 'RankShark Track 活动与客户搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['Harbor Dental', 'dentist Austin', 'campaign keywords']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        if (typeof query !== 'string' || !query.trim()) {
          return {
            ok: false,
            latencyMs: Date.now() - started,
            error: { kind: 'invalid', message: '查询关键词不能为空' }
          };
        }
        const [campaigns, clients] = await Promise.all([
          loadRecords('campaign', ctx),
          loadRecords('client', ctx)
        ]);
        const rows = [
          ...campaigns.map((record) => ({ type: 'campaign', record })),
          ...clients.map((record) => ({ type: 'client', record }))
        ];
        const results = buildResults(rows, queryTokens(query), searchLimit(options?.recallLimit));
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: error?.message || 'RankShark Track 读取失败' }
        };
      }
    }
  }
};
