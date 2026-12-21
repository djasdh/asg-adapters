const ADAPTER = 'shippo-2352b807';

const RE_ADDRESS = /^address=([A-Za-z0-9_-]{8,64})$/;
const RE_PACKAGE = /^package=([A-Za-z0-9_-]{8,64})$/;
const RE_TRACK = /^music-track=([a-z0-9_]+)\/([A-Za-z0-9-]{6,40})$/;

function fail(code, message) {
  throw Object.assign(new Error(message), { code });
}

function upstreamCode(message) {
  const text = String(message || '');
  if (/not found|404|no such/i.test(text)) return 'OBJECT_NOT_FOUND';
  if (/401|403|auth|oauth|unauthori[sz]ed|sign.?in/i.test(text)) return 'OBJECT_AUTH_REQUIRED';
  return 'UPSTREAM_ERROR';
}

function parseContent(content) {
  if (!Array.isArray(content)) return undefined;
  const parts = content
    .filter((item) => item && typeof item.text === 'string')
    .map((item) => item.text.trim())
    .filter(Boolean);
  if (parts.length === 0) return undefined;
  const joined = parts.join('\n');
  try {
    return JSON.parse(joined);
  } catch {
    return { text: joined };
  }
}

function extractPayload(result) {
  if (result && result.structuredContent != null) return result.structuredContent;
  return parseContent(result && result.content);
}

function throwIfEnvelopeError(payload) {
  if (payload && payload.ok === false) {
    const msg = payload.error?.message || payload.message || '上游返回失败';
    fail(upstreamCode(msg), msg);
  }
}

async function callTool(ctx, tool, args, signal) {
  const result = await ctx.mcp.call(tool, args, signal ? { signal } : undefined);
  if (result && result.isError) {
    const text = Array.isArray(result.content)
      ? result.content.map((x) => x && x.text).filter(Boolean).join(' ')
      : '';
    const msg = text || '上游工具调用失败';
    fail(upstreamCode(msg), msg);
  }
  const payload = extractPayload(result);
  if (payload == null) fail('UPSTREAM_ERROR', '上游未返回可解析内容');
  throwIfEnvelopeError(payload);
  return payload;
}

function expectObject(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    fail('UPSTREAM_ERROR', '上游返回结构不是对象');
  }
  return payload;
}

export async function resolve(address, { signal, version }, ctx) {
  let m = RE_ADDRESS.exec(address);
  if (m) {
    try {
      const data = await callTool(ctx, 'GetAddress', { object_id: m[1] }, signal);
      return { type: 'address', data: expectObject(data) };
    } catch (e) {
      throw e;
    }
  }

  m = RE_PACKAGE.exec(address);
  if (m) {
    const data = await callTool(ctx, 'GetParcel', { object_id: m[1] }, signal);
    return { type: 'package', data: expectObject(data) };
  }

  m = RE_TRACK.exec(address);
  if (m) {
    const data = await callTool(
      ctx,
      'GetTrack',
      { carrier: m[1], tracking_number: m[2] },
      signal,
    );
    return { type: 'music-track', data: expectObject(data) };
  }

  fail('OBJECT_INVALID_REF', `无法识别的地址: ${address}`);
}

export function pickRows(payload) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') return [];
  if (Array.isArray(payload.results)) return payload.results;
  if (payload.data && Array.isArray(payload.data.results)) return payload.data.results;
  if (Array.isArray(payload.data)) return payload.data;
  if (Array.isArray(payload.items)) return payload.items;
  return [];
}

function rowId(row) {
  if (!row || typeof row !== 'object') return '';
  const id = row.object_id ?? row.objectId ?? row.id;
  return typeof id === 'string' || typeof id === 'number' ? String(id) : '';
}

function rowText(row) {
  const parts = [
    row.name,
    row.company,
    row.street1,
    row.street2,
    row.city,
    row.state,
    row.zip,
    row.country,
  ]
    .filter((v) => typeof v === 'string' && v.trim())
    .map((v) => v.trim());
  const id = rowId(row);
  return parts.length ? `${parts.join(' ')} (${id})` : `地址 ${id}`;
}

function matchesQuery(row, q) {
  const haystack = [
    row.name,
    row.company,
    row.street1,
    row.street2,
    row.city,
    row.state,
    row.zip,
    row.country,
    rowId(row),
  ]
    .filter((v) => typeof v === 'string' || typeof v === 'number')
    .map((v) => String(v).toLowerCase())
    .join(' ');
  return haystack.includes(q.toLowerCase());
}

export const engine = {
  id: 'gateway.search:shippo-2352b807',
  group: 'gateway.search',
  name: 'shippo-2352b807',
  displayName: 'Shippo 地址候选搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['350 Fifth Ave New York', 'Hacker Way Menlo Park', 'USPS 9400111899223100001236'],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      const q = String(query ?? '').trim();
      if (!q) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: '查询不能为空' },
        };
      }
      try {
        const payload = await callTool(ctx, 'ListAddresses', { results: 100 }, options?.signal);
        const rows = pickRows(payload);
        const limit = Math.max(1, Math.min(Number(options?.recallLimit) || 10, 50));
        const results = rows
          .filter((row) => matchesQuery(row, q))
          .slice(0, limit)
          .map((row) => {
            const id = rowId(row);
            if (!id) return null;
            return {
              ref: `${ADAPTER}@address=${id}`,
              text: rowText(row),
            };
          })
          .filter(Boolean);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (e) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: e?.message || '搜索失败' },
        };
      }
    },
  },
};
