const ADAPTER = 'calibration-ledger-forecast-track-re-9437fdd5';
const SOURCE = 'calibration_ledger_track';
const REF_PREFIX = `${ADAPTER}@track-record=`;

const KNOWN_ORGS = {
  imf: {
    org: 'IMF',
    title: 'IMF（国际货币基金组织）',
    aliases: ['imf', '国际货币基金组织', 'international monetary fund'],
  },
  oecd: {
    org: 'OECD',
    title: 'OECD（经合组织）',
    aliases: ['oecd', '经合组织', 'organisation for economic co-operation and development', 'organization for economic cooperation and development'],
  },
  fed: {
    org: 'Fed',
    title: 'Federal Reserve（美联储）',
    aliases: ['fed', 'federal reserve', '美联储', 'frb'],
  },
  'ecb-spf': {
    org: 'ECB SPF',
    title: 'ECB SPF（欧洲央行预测调查）',
    aliases: ['ecb spf', 'ecb', 'spf', '欧洲央行'],
  },
};

function normalizeQuery(query) {
  return String(query ?? '').trim().toLowerCase();
}

function matchKnown(query) {
  const out = [];
  for (const [token, info] of Object.entries(KNOWN_ORGS)) {
    if (info.aliases.some((alias) => query.includes(alias))) {
      out.push({ token, org: info.org, title: info.title });
    }
  }
  return out;
}

function issuerToken(query) {
  const raw = String(query ?? '').trim();
  const slug = raw.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
  if (!slug) return null;
  return `issuer-${slug}`;
}

function issuerOrgFromToken(token) {
  const match = /^issuer-([A-Za-z0-9][A-Za-z0-9.-]{0,39})$/.exec(token);
  if (!match) return null;
  const org = match[1].replace(/[-.]+/g, ' ').trim();
  return org || null;
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function contentText(result) {
  if (!Array.isArray(result?.content)) return '';
  return result.content
    .map((part) => (typeof part?.text === 'string' ? part.text : ''))
    .filter(Boolean)
    .join('\n')
    .trim();
}

function upstreamError(result) {
  const message = contentText(result) || '上游调用失败';
  if (/auth|token|401|403|credential|apify/i.test(message)) {
    return Object.assign(new Error(`上游需要 Apify 凭据：${message}`), {
      code: 'OBJECT_AUTH_REQUIRED',
    });
  }
  return new Error(message);
}

function parseResult(result) {
  if (result?.isError) throw upstreamError(result);
  if (result?.structuredContent !== undefined) return result.structuredContent;
  const text = contentText(result);
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('上游返回的不是有效 JSON');
  }
}

function firstRowArray(obj) {
  if (!isObject(obj)) return null;
  for (const key of ['items', 'records', 'results', 'rows', 'forecasts']) {
    if (Array.isArray(obj[key])) return obj[key];
  }
  return null;
}

function extractRows(payload) {
  if (Array.isArray(payload)) return payload;
  for (const obj of [payload, payload?.data, payload?.result]) {
    const rows = firstRowArray(obj);
    if (rows) return rows;
  }
  if (isObject(payload) && Object.keys(payload).length > 0) return [payload];
  return [];
}

async function callLedger(organization, maxItems, ctx) {
  const result = await ctx.mcp.call(SOURCE, { organization, maxItems });
  return extractRows(parseResult(result));
}

function scalar(value) {
  return typeof value === 'object' && value !== null ? JSON.stringify(value) : String(value);
}

function summarize(title, rows) {
  const first = rows[0] ?? {};
  const parts = [title, `${rows.length} 条预测记录`];
  for (const key of ['indicator', 'metric', 'variable', 'series', 'horizon', 'vintage', 'error', 'bias']) {
    if (first[key] !== undefined && first[key] !== null) {
      parts.push(`${key}: ${scalar(first[key])}`);
    }
  }
  if (parts.length === 2) {
    parts.push(`首条字段: ${Object.keys(first).slice(0, 5).join(',')}`);
  }
  return parts.join(' | ').replace(/\s+/g, ' ').trim();
}

function makeCandidate(token, title, rows) {
  return {
    ref: REF_PREFIX + token,
    text: summarize(title, rows),
  };
}

async function fetchKnown(matches, recall, ctx) {
  const out = [];
  for (const match of matches) {
    const rows = await callLedger(match.org, Math.min(recall, 5), ctx);
    if (rows.length > 0) {
      out.push(makeCandidate(match.token, match.title, rows));
    }
  }
  return out;
}

async function collectCandidates(query, options, ctx) {
  const q = normalizeQuery(query);
  const recall = Math.max(1, Number(options?.recallLimit) || 10);
  const known = matchKnown(q);
  if (known.length > 0) {
    return fetchKnown(known.slice(0, Math.min(recall, 4)), recall, ctx);
  }
  const token = issuerToken(query);
  if (!token) return [];
  const raw = String(query ?? '').trim();
  const rows = await callLedger(raw, Math.min(recall, 5), ctx);
  if (rows.length === 0) return [];
  return [makeCandidate(token, `${raw}（机构/上市发行人）`, rows)];
}

function resolveTarget(token) {
  const known = KNOWN_ORGS[token.toLowerCase()];
  if (known) return { org: known.org, title: known.title };
  const issuer = issuerOrgFromToken(token);
  if (!issuer) return null;
  return { org: issuer, title: `${issuer}（机构/上市发行人）` };
}

export const engine = {
  id: 'gateway.search:calibration-ledger',
  group: 'gateway.search',
  name: 'calibration-ledger',
  displayName: '预测校准账本',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['IMF 预测误差', 'Federal Reserve 通胀预测偏差', 'ECB SPF 预测记录', 'AAPL 预测记录'],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const q = String(query ?? '').trim();
        if (!q) {
          throw Object.assign(new Error('查询不能为空'), { code: 'SEARCH_INVALID_QUERY' });
        }
        const results = await collectCandidates(q, options, ctx);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: error?.message || '搜索失败' },
        };
      }
    },
  },
};

export async function resolve(address, { signal, version }, ctx) {
  const match = /^track-record=([A-Za-z0-9][A-Za-z0-9.-]{0,63})$/.exec(address);
  if (!match) {
    throw Object.assign(new Error('未知地址'), { code: 'OBJECT_INVALID_REF' });
  }
  const target = resolveTarget(match[1]);
  if (!target) {
    throw Object.assign(new Error('无法识别的机构标识'), { code: 'OBJECT_NOT_FOUND' });
  }
  const rows = await callLedger(target.org, 200, ctx);
  if (rows.length === 0) {
    throw Object.assign(new Error('未找到该机构的预测记录'), { code: 'OBJECT_NOT_FOUND' });
  }
  return {
    type: 'track-record',
    data: {
      organization: target.org,
      title: target.title,
      count: rows.length,
      records: rows,
    },
  };
}
