const ADAPTER = 'reportgem-global-research-b715e419';
const PAGE_SIZE = 6;
const SOURCE_TYPES = Object.freeze({
  sec: 'filing',
  china_filing: 'filing',
  meeting: 'earnings',
  china_meeting: 'earnings',
});
const PATH_RE = /^(filing|earnings)\/(sec|china_filing|meeting|china_meeting)\/([^/]+)$/;
const SEARCH_DEFS = Object.freeze([
  {
    tool: 'reportgem_search_filings',
    base: { market: 'all', form_type: 'all' },
  },
  {
    tool: 'reportgem_search_meetings',
    base: { region: 'all', output_language: 'en' },
  },
]);

function codedError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

function invalidRef(message = '未知地址') {
  return codedError('OBJECT_INVALID_REF', message);
}

function safeDecode(segment) {
  try {
    return decodeURIComponent(segment);
  } catch {
    throw invalidRef('地址编码无效');
  }
}

function parseStartPage(raw) {
  if (raw === null) return null;
  if (!/^\d+$/.test(raw)) throw invalidRef('start_page 无效');
  const page = Number(raw);
  if (page < 1 || page > 1000000) throw invalidRef('start_page 超出范围');
  return page;
}

function parseAddress(address) {
  const raw = String(address ?? '');
  const question = raw.indexOf('?');
  const path = question < 0 ? raw : raw.slice(0, question);
  const match = PATH_RE.exec(path);
  if (!match) throw invalidRef();
  const type = SOURCE_TYPES[match[2]];
  if (type !== match[1]) throw invalidRef('来源类型与对象类型不匹配');
  const sourceId = safeDecode(match[3]);
  if (!sourceId || sourceId.length > 128) throw invalidRef('source_id 无效');
  const params = new URLSearchParams(question < 0 ? '' : raw.slice(question + 1));
  return {
    type,
    sourceType: match[2],
    sourceId,
    cursor: params.get('cursor') || '',
    startPage: parseStartPage(params.get('start_page')),
  };
}

function readText(result) {
  if (!Array.isArray(result?.content)) return '';
  return result.content
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n');
}

function isAuthMessage(message) {
  const text = String(message || '').toLowerCase();
  return [
    '401',
    'unauthorized',
    'oauth',
    'authenticate',
    'authentication',
    'login',
    'sign in',
    'not logged',
  ].some((needle) => text.includes(needle));
}

function upstreamFailure(message) {
  const detail = message || '上游读取失败';
  const code = isAuthMessage(detail) ? 'OBJECT_AUTH_REQUIRED' : 'OBJECT_UPSTREAM_ERROR';
  return codedError(code, detail);
}

function decodeResult(result) {
  if (result?.isError) {
    throw upstreamFailure(readText(result) || '上游工具返回错误');
  }
  if (result && result.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }
  const text = readText(result);
  if (!text) throw codedError('OBJECT_UPSTREAM_ERROR', '上游未返回内容');
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function isEmptyPayload(payload) {
  if (payload === null || payload === undefined) return true;
  if (typeof payload === 'string') return payload.trim() === '';
  if (Array.isArray(payload)) return payload.length === 0;
  if (typeof payload === 'object') return Object.keys(payload).length === 0;
  return false;
}

function evidenceArgs(parsed) {
  const args = {
    source_type: parsed.sourceType,
    source_id: parsed.sourceId,
    reading_mode: 'sequential',
    max_passages: PAGE_SIZE,
  };
  if (parsed.cursor) args.cursor = parsed.cursor;
  else if (parsed.startPage !== null) args.start_page = parsed.startPage;
  return args;
}

function makeLinks(payload, parsed) {
  if (!payload || typeof payload !== 'object') return undefined;
  if (payload.has_more !== true || typeof payload.next_cursor !== 'string' || !payload.next_cursor) {
    return undefined;
  }
  const id = encodeURIComponent(parsed.sourceId);
  const cursor = encodeURIComponent(payload.next_cursor);
  return {
    next: {
      ref: `${ADAPTER}@${parsed.type}/${parsed.sourceType}/${id}?cursor=${cursor}`,
      text: '继续读取下一页原文摘录',
    },
  };
}

export async function resolve(address, { signal, version } = {}, ctx) {
  const parsed = parseAddress(address);
  let result;
  try {
    result = await ctx.mcp.call('reportgem_get_evidence', evidenceArgs(parsed));
  } catch (err) {
    if (err?.code) throw err;
    throw upstreamFailure(err?.message);
  }
  const payload = decodeResult(result);
  if (isEmptyPayload(payload)) {
    throw codedError('OBJECT_NOT_FOUND', '未读取到该对象的原文摘录');
  }
  const data = {
    kind: parsed.type,
    sourceType: parsed.sourceType,
    sourceId: parsed.sourceId,
    readingMode: 'sequential',
    pageSize: PAGE_SIZE,
    evidence: payload,
  };
  const links = makeLinks(payload, parsed);
  return links ? { type: parsed.type, data, links } : { type: parsed.type, data };
}

function payloadItems(payload) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') return [];
  for (const key of ['results', 'sources', 'items', 'hits']) {
    if (Array.isArray(payload[key])) return payload[key];
  }
  return payload.data === undefined ? [] : payloadItems(payload.data);
}

function scalar(value) {
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return '';
}

function pickScalar(entry, keys) {
  for (const key of keys) {
    const value = scalar(entry[key]);
    if (value) return value;
  }
  return '';
}

function singleLine(text, maxLength) {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  return cleaned.length > maxLength ? `${cleaned.slice(0, maxLength - 1)}…` : cleaned;
}

function candidateText(entry, type) {
  const title = pickScalar(entry, [
    'title',
    'name',
    'report_title',
    'filing_title',
    'meeting_title',
  ]);
  const date = pickScalar(entry, [
    'date',
    'publish_date',
    'published_at',
    'filing_date',
    'meeting_date',
  ]);
  const org = pickScalar(entry, [
    'institution',
    'broker',
    'company',
    'source_name',
    'organization',
  ]);
  const excerpt = pickScalar(entry, [
    'excerpt',
    'summary',
    'snippet',
    'abstract',
    'match',
    'description',
  ]);
  const label = type === 'filing' ? '公告' : '业绩会/纪要';
  return singleLine([label, title, org, date, excerpt].filter(Boolean).join(' · '), 600);
}

function candidateFrom(entry) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null;
  const sourceType = scalar(entry.source_type ?? entry.sourceType).toLowerCase();
  const sourceId = scalar(entry.source_id ?? entry.sourceId);
  const type = SOURCE_TYPES[sourceType];
  if (!type || !sourceId || sourceId.length > 128) return null;
  const ref = `${ADAPTER}@${type}/${sourceType}/${encodeURIComponent(sourceId)}`;
  return { ref, text: candidateText(entry, type) };
}

function mergeGroups(groups) {
  const queues = groups.map((group) => group.slice());
  const merged = [];
  let added = true;
  while (added) {
    added = false;
    for (const queue of queues) {
      if (queue.length) {
        merged.push(queue.shift());
        added = true;
      }
    }
  }
  return merged;
}

function dedupe(items) {
  const seen = new Set();
  const unique = [];
  for (const item of items) {
    if (!seen.has(item.ref)) {
      seen.add(item.ref);
      unique.push(item);
    }
  }
  return unique;
}

async function runOne(def, query, limit, ctx) {
  try {
    const result = await ctx.mcp.call(def.tool, { ...def.base, query, limit });
    const payload = decodeResult(result);
    const items = payloadItems(payload).map(candidateFrom).filter(Boolean);
    return { items, error: null };
  } catch (err) {
    return { items: [], error: err };
  }
}

async function runSearch(query, limit, ctx) {
  const settled = await Promise.all(SEARCH_DEFS.map((def) => runOne(def, query, limit, ctx)));
  const errors = settled.map((item) => item.error).filter(Boolean);
  const merged = mergeGroups(settled.map((item) => item.items));
  const items = dedupe(merged).slice(0, limit);
  if (items.length === 0 && errors.length > 0) throw errors[0];
  return items;
}

export const engine = {
  id: `gateway.search:${ADAPTER}`,
  group: 'gateway.search',
  name: ADAPTER,
  displayName: 'ReportGem 公告与业绩记录',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: [
        'NVIDIA 10-K risk factors',
        'TSMC latest earnings call advanced node capacity',
      ],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options = {}, ctx) {
      const started = Date.now();
      try {
        const q = String(query ?? '').trim();
        if (!q) {
          return {
            ok: false,
            latencyMs: Date.now() - started,
            error: { kind: 'api', message: 'query 不能为空' },
          };
        }
        const recall = Number.isInteger(options?.recallLimit) ? options.recallLimit : 10;
        const limit = Math.max(1, Math.min(20, recall));
        const items = await runSearch(q, limit, ctx);
        return {
          ok: true,
          latencyMs: Date.now() - started,
          results: items.map((item) => ({ ref: item.ref, text: item.text })),
        };
      } catch (err) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: err?.message || '检索失败' },
        };
      }
    },
  },
};
