const ADAPTER = 'secondlayer-de1e7777';
const CONTRACT_ID_RE = /^(?:SP|SM|ST|SN)[0-9A-Z]{26,45}\.[a-zA-Z][a-zA-Z0-9_-]{0,127}$/;
const EVENT_TYPE_RE = /^[a-z][a-z0-9_]*$/;
const CONTRACT_ID_KEYS = ['contractId', 'contract_id', 'id'];
const CONTRACT_LIST_KEYS = ['contracts', 'data', 'items', 'results'];
const EVENT_QUERY_KEYS = ['contractId', 'fromHeight', 'toHeight', 'limit', 'order', 'cursor'];

const ERROR_CODES = {
  'status:404': 'OBJECT_NOT_FOUND',
  'type:not_found': 'OBJECT_NOT_FOUND',
  'status:401': 'OBJECT_AUTH_REQUIRED',
  'status:403': 'OBJECT_AUTH_REQUIRED',
  'type:unauthorized': 'OBJECT_AUTH_REQUIRED',
  'status:429': 'OBJECT_RATE_LIMITED',
  'type:rate_limited': 'OBJECT_RATE_LIMITED',
};

function fail(message, code) {
  throw Object.assign(new Error(message), { code });
}

function asObject(value) {
  if (value !== null && typeof value === 'object') return value;
  return {};
}

function classifyError(status, type) {
  return ERROR_CODES[`status:${status}`] ?? ERROR_CODES[`type:${type}`] ?? 'OBJECT_UPSTREAM_ERROR';
}

function failureMessage(raw, data) {
  if (typeof raw.message === 'string' && raw.message.length > 0) return raw.message;
  if (typeof data === 'string' && data.length > 0) return data;
  return '上游调用失败';
}

function normalizeFailure(data) {
  const envelope = asObject(data);
  const raw = asObject(envelope.error ?? envelope);
  const status = Number(raw.status) || 0;
  const type = typeof raw.type === 'string' ? raw.type : '';
  return {
    code: classifyError(status, type),
    message: failureMessage(raw, data),
  };
}

function textContent(response) {
  const content = response.content;
  if (!Array.isArray(content)) return null;
  const item = content.find((entry) => entry && entry.type === 'text');
  if (!item) return null;
  return typeof item.text === 'string' ? item.text : null;
}

function decodeResult(response) {
  if (!response) return null;
  if (response.structuredContent !== undefined) return response.structuredContent;
  const text = textContent(response);
  if (text === null) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function errorMessage(error) {
  if (error instanceof Error) return error.message;
  return String(error);
}

async function callUpstream(ctx, tool, args) {
  let response;
  try {
    response = await ctx.mcp.call(tool, args);
  } catch (error) {
    return {
      ok: false,
      failure: { code: 'OBJECT_UPSTREAM_ERROR', message: errorMessage(error) },
    };
  }
  const data = decodeResult(response);
  if (response?.isError) return { ok: false, failure: normalizeFailure(data) };
  if (data === null || data === undefined) {
    return {
      ok: false,
      failure: { code: 'OBJECT_UPSTREAM_ERROR', message: '上游返回空响应' },
    };
  }
  return { ok: true, data };
}

function isContractId(value) {
  return typeof value === 'string' && CONTRACT_ID_RE.test(value);
}

function contractRef(contractId) {
  return `${ADAPTER}@contract=${contractId}`;
}

function parseContractAddress(address) {
  const match = /^contract=(.+)$/.exec(address);
  if (!match) fail('未知 contract 地址', 'OBJECT_INVALID_REF');
  const contractId = match[1];
  if (!isContractId(contractId)) fail('contractId 不是有效的 Stacks 合约地址', 'OBJECT_INVALID_REF');
  return contractId;
}

async function resolveContract(address, ctx) {
  const contractId = parseContractAddress(address);
  const result = await callUpstream(ctx, 'contracts_get_abi', { contractId });
  if (!result.ok) fail(result.failure.message, result.failure.code);
  if (result.data === null || typeof result.data !== 'object' || Array.isArray(result.data)) {
    fail('上游合约响应不是对象', 'OBJECT_UPSTREAM_ERROR');
  }
  return { type: 'contract', data: result.data };
}

function parseNonNegInt(value, name) {
  if (!/^\d+$/.test(value)) fail(`${name} 必须是非负整数`, 'OBJECT_INVALID_REF');
  return Number(value);
}

function parseLimit(value) {
  if (!/^\d+$/.test(value)) fail('limit 必须是整数', 'OBJECT_INVALID_REF');
  const limit = Number(value);
  if (limit < 1 || limit > 200) fail('limit 必须在 1 到 200 之间', 'OBJECT_INVALID_REF');
  return limit;
}

function parseOrder(value) {
  if (value !== 'asc' && value !== 'desc') fail('order 只能是 asc 或 desc', 'OBJECT_INVALID_REF');
  return value;
}

const EVENT_ARG_BUILDERS = {
  contractId(args, value) {
    if (!isContractId(value)) fail('contractId 不是有效的 Stacks 合约地址', 'OBJECT_INVALID_REF');
    args.contractId = value;
  },
  fromHeight(args, value) {
    args.fromHeight = parseNonNegInt(value, 'fromHeight');
  },
  toHeight(args, value) {
    args.toHeight = parseNonNegInt(value, 'toHeight');
  },
  limit(args, value) {
    args.limit = parseLimit(value);
  },
  order(args, value) {
    args.order = parseOrder(value);
  },
  cursor(args, value) {
    args.cursor = value;
  },
};

function parseEventQuery(raw) {
  const params = {};
  if (!raw) return params;
  const search = new URLSearchParams(raw);
  for (const [key, value] of search) {
    if (!Object.hasOwn(EVENT_ARG_BUILDERS, key)) {
      fail(`未知事件参数: ${key}`, 'OBJECT_INVALID_REF');
    }
    if (value.length > 0) params[key] = value;
  }
  return params;
}

function buildEventArgs(eventType, params) {
  const args = { eventType };
  for (const [key, value] of Object.entries(params)) {
    EVENT_ARG_BUILDERS[key](args, value);
  }
  return args;
}

function parseEventAddress(address) {
  const match = /^event=([^?]+)(?:\?(.*))?$/.exec(address);
  if (!match) fail('未知 event 地址', 'OBJECT_INVALID_REF');
  let eventType;
  try {
    eventType = decodeURIComponent(match[1]);
  } catch {
    fail('eventType 编码无效', 'OBJECT_INVALID_REF');
  }
  if (!EVENT_TYPE_RE.test(eventType)) fail('eventType 格式无效', 'OBJECT_INVALID_REF');
  const params = parseEventQuery(match[2] ?? '');
  return { eventType, params, args: buildEventArgs(eventType, params) };
}

function buildEventRef(eventType, params) {
  const query = new URLSearchParams();
  for (const key of EVENT_QUERY_KEYS) {
    const value = params[key];
    if (value === undefined || value === '') continue;
    query.set(key, String(value));
  }
  const suffix = query.toString();
  const encodedType = encodeURIComponent(eventType);
  return `${ADAPTER}@event=${encodedType}${suffix ? `?${suffix}` : ''}`;
}

function eventNextCursor(data) {
  const value = data.next_cursor;
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function eventPageLinks(eventType, params, data) {
  const cursor = eventNextCursor(data);
  if (!cursor) return undefined;
  return {
    next: {
      ref: buildEventRef(eventType, { ...params, cursor }),
      text: '下一页事件',
    },
  };
}

async function resolveEvent(address, ctx) {
  const parsed = parseEventAddress(address);
  const result = await callUpstream(ctx, 'index_events', parsed.args);
  if (!result.ok) fail(result.failure.message, result.failure.code);
  if (!Array.isArray(result.data?.events)) fail('上游事件响应缺少 events 数组', 'OBJECT_UPSTREAM_ERROR');
  const links = eventPageLinks(parsed.eventType, parsed.params, result.data);
  if (!links) return { type: 'event', data: result.data };
  return { type: 'event', data: result.data, links };
}

export async function resolve(address, _options, ctx) {
  if (typeof address !== 'string') fail('地址必须是字符串', 'OBJECT_INVALID_REF');
  if (address.startsWith('contract=')) return resolveContract(address, ctx);
  if (address.startsWith('event=')) return resolveEvent(address, ctx);
  fail('未知地址', 'OBJECT_INVALID_REF');
}

function contractIdOf(row) {
  if (isContractId(row)) return row;
  if (!row || typeof row !== 'object') return null;
  for (const key of CONTRACT_ID_KEYS) {
    const value = row[key];
    if (isContractId(value)) return value;
  }
  return null;
}

function findContractArray(value, depth = 0) {
  if (Array.isArray(value)) return value;
  if (!value || typeof value !== 'object' || depth > 2) return null;
  for (const key of CONTRACT_LIST_KEYS) {
    const found = findContractArray(value[key], depth + 1);
    if (found) return found;
  }
  return null;
}

function contractText(row, contractId) {
  let extra = '';
  if (row && typeof row === 'object') {
    try {
      extra = JSON.stringify(row);
    } catch {
      extra = '';
    }
  }
  const text = extra && extra !== '{}' ? `${contractId} ${extra}` : contractId;
  return text.replace(/\s+/g, ' ').slice(0, 1200);
}

function collectContractResults(rows, limit) {
  const seen = new Set();
  const results = [];
  for (const row of rows) {
    const contractId = contractIdOf(row);
    if (!contractId || seen.has(contractId)) continue;
    seen.add(contractId);
    results.push({
      ref: contractRef(contractId),
      text: contractText(row, contractId),
    });
    if (results.length >= limit) break;
  }
  return results;
}

function recallLimit(options) {
  const value = Number(options?.recallLimit);
  if (!Number.isFinite(value) || value < 1) return 20;
  return Math.min(Math.floor(value), 100);
}

function searchError(started, message) {
  return {
    ok: false,
    latencyMs: Date.now() - started,
    error: { kind: 'api', message },
  };
}

async function searchContracts(query, options, ctx) {
  const started = Date.now();
  const trait = typeof query === 'string' ? query.trim() : '';
  if (!trait) return searchError(started, '查询不能为空，请提供 SIP 特性，例如 sip-010');
  const limit = recallLimit(options);
  const result = await callUpstream(ctx, 'contracts_find', { trait, limit });
  if (!result.ok) return searchError(started, result.failure.message);
  const rows = findContractArray(result.data);
  if (!rows) return searchError(started, '上游合约列表响应格式无法识别');
  return {
    ok: true,
    latencyMs: Date.now() - started,
    results: collectContractResults(rows, limit),
  };
}

export const engine = {
  id: 'gateway.search:secondlayer-de1e7777',
  group: 'gateway.search',
  name: 'secondlayer-de1e7777',
  displayName: 'SecondLayer 合约',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['sip-010', 'sip-009', 'sip-013'],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      return searchContracts(query, options, ctx);
    },
  },
};
