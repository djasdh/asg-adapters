const ADAPTER = 'borme-c410d9eb';
const SOURCE_SEARCH = 'borme_c410d9eb_search_events';
const SOURCE_COMPANY = 'borme_c410d9eb_get_company';
const NIF_RE = /^[A-Z0-9]{9}$/;

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function firstText(content) {
  if (!Array.isArray(content)) return '';
  for (const part of content) {
    if (part && part.type === 'text' && typeof part.text === 'string') return part.text;
  }
  return '';
}

function parsePayload(result) {
  if (!result) throw fail('上游未返回结果');
  if (result.isError) {
    const message = firstText(result.content) || '上游工具返回错误';
    const code = /401|403|api.?key|auth|unauthor/i.test(message)
      ? 'OBJECT_AUTH_REQUIRED'
      : undefined;
    throw fail(message, code);
  }
  if (result.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }
  const text = firstText(result.content);
  if (!text) throw fail('上游未返回可解析数据');
  try {
    return JSON.parse(text);
  } catch {
    throw fail('上游返回的内容不是 JSON');
  }
}

async function callTool(ctx, source, args) {
  const result = await ctx.mcp.call(source, args);
  return parsePayload(result);
}

function isMissingCompany(payload) {
  if (payload === null || payload === undefined) return true;
  if (typeof payload !== 'object') return true;
  if (payload.found === false) return true;
  if ('company' in payload) return payload.company === null || payload.company === undefined;
  return false;
}

export async function resolve(address, { signal, version }, ctx) {
  const match = /^company=([A-Za-z0-9-]{5,20})$/.exec(address);
  if (!match) throw fail('未知地址，格式应为 company=<NIF>', 'OBJECT_INVALID_REF');
  const nif = match[1].toUpperCase();
  if (!NIF_RE.test(nif)) throw fail('无效的公司 NIF', 'OBJECT_INVALID_REF');
  const data = await callTool(ctx, SOURCE_COMPANY, { nif });
  if (isMissingCompany(data)) throw fail('未找到该公司', 'OBJECT_NOT_FOUND');
  return { type: 'company', data };
}

function safeText(value) {
  if (value === null || value === undefined) return '';
  return String(value).replace(/\s+/g, ' ').trim();
}

function field(obj, keys) {
  for (const key of keys) {
    const value = obj?.[key];
    if (value !== undefined && value !== null && value !== '') return value;
  }
  return '';
}

function eventList(payload) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') return [];
  if (Array.isArray(payload.events)) return payload.events;
  if (payload.data && Array.isArray(payload.data.events)) return payload.data.events;
  return [];
}

function companyOf(event) {
  if (!event || typeof event !== 'object') return null;
  const nif = safeText(field(event, ['company_nif', 'nif'])).toUpperCase();
  if (!NIF_RE.test(nif)) return null;
  const name = safeText(field(event, ['company_name', 'name']));
  return { nif, name };
}

function eventText(event, companyName, nif) {
  const date = safeText(field(event, ['date', 'publication_date']));
  const actType = safeText(field(event, ['act_type', 'event_type', 'type']));
  const description = safeText(field(event, ['description', 'summary', 'title']));
  const parts = [];
  if (date) parts.push(date);
  if (companyName) parts.push(companyName);
  parts.push(nif);
  if (actType) parts.push(actType);
  if (description) parts.push(description);
  return parts.join(' · ').slice(0, 500);
}

function normalizeRecall(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 1) return 10;
  return Math.min(50, Math.floor(n));
}

function collectResults(events, recall) {
  const results = [];
  const seen = new Set();
  for (const event of events) {
    if (results.length >= recall) break;
    const company = companyOf(event);
    if (!company || seen.has(company.nif)) continue;
    seen.add(company.nif);
    results.push({
      ref: `${ADAPTER}@company=${company.nif}`,
      text: eventText(event, company.name, company.nif)
    });
  }
  return results;
}

export const engine = {
  id: 'gateway.search:borme-c410d9eb',
  group: 'gateway.search',
  name: 'borme-c410d9eb',
  displayName: 'BORME 公司事件',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['Inditex', 'Telefónica', 'Acerinox']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const q = safeText(query);
        if (!q) {
          return { ok: true, latencyMs: Date.now() - started, results: [] };
        }
        const recall = normalizeRecall(options?.recallLimit);
        const limit = Math.min(50, Math.max(10, recall * 3));
        const payload = await callTool(ctx, SOURCE_SEARCH, {
          company_name_contains: q,
          limit
        });
        return {
          ok: true,
          latencyMs: Date.now() - started,
          results: collectResults(eventList(payload), recall)
        };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: {
            kind: 'api',
            message: safeText(error?.message) || '搜索失败'
          }
        };
      }
    }
  }
};
