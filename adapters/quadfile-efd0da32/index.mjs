const ADAPTER_ID = 'quadfile-efd0da32';
const SEARCH_TOOL = 'search_schools';
const SCHOOL_KEYS = ['results', 'schools', 'items', 'data', 'matches', 'rows', 'records'];
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,99}$/;

function errorWithCode(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function cleanText(value) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

function toolErrorText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  const parts = content
    .filter((item) => item?.type === 'text' && typeof item.text === 'string')
    .map((item) => item.text.trim())
    .filter(Boolean);
  return parts.join(' ') || '上游工具调用失败';
}

function parseJsonText(text) {
  if (typeof text !== 'string') return null;
  const source = text.trim();
  try {
    return JSON.parse(source);
  } catch (_) {
    // Continue below for JSON embedded in surrounding text.
  }
  const start = source.search(/[\[{]/);
  if (start < 0) return null;
  const end = Math.max(source.lastIndexOf('}'), source.lastIndexOf(']'));
  if (end <= start) return null;
  try {
    return JSON.parse(source.slice(start, end + 1));
  } catch (_) {
    return null;
  }
}

function decodePayload(result) {
  if (result?.structuredContent != null) return result.structuredContent;
  const content = Array.isArray(result?.content) ? result.content : [];
  for (const item of content) {
    if (item?.type !== 'text' || typeof item.text !== 'string') continue;
    const parsed = parseJsonText(item.text);
    if (parsed != null) return parsed;
  }
  return null;
}

async function callTool(ctx, tool, args, signal) {
  const result = await ctx.mcp.call(tool, args, { signal });
  if (result?.isError) {
    throw errorWithCode(toolErrorText(result), 'UPSTREAM_ERROR');
  }
  const payload = decodePayload(result);
  if (payload == null) {
    throw errorWithCode('上游返回了无法解析的结果', 'UPSTREAM_BAD_RESPONSE');
  }
  return payload;
}

function isSchoolRecord(value) {
  return Boolean(value)
    && typeof value === 'object'
    && !Array.isArray(value)
    && (typeof value.school_id === 'string' || typeof value.slug === 'string');
}

function collectFromArray(items, depth, out) {
  for (const item of items) {
    collectSchools(item, depth + 1, out);
  }
}

function collectFromObject(value, depth, out) {
  if (isSchoolRecord(value)) {
    out.push(value);
    return;
  }
  for (const key of SCHOOL_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(value, key)) continue;
    collectSchools(value[key], depth + 1, out);
  }
}

function collectSchools(value, depth, out) {
  if (depth > 5 || value == null) return;
  if (Array.isArray(value)) {
    collectFromArray(value, depth, out);
    return;
  }
  if (typeof value === 'object') {
    collectFromObject(value, depth, out);
  }
}

function schoolIdOf(record) {
  const id = record?.school_id ?? record?.slug;
  return typeof id === 'string' && SLUG_RE.test(id) ? id : null;
}

function extractSchools(payload) {
  const found = [];
  collectSchools(payload, 0, found);
  const seen = new Set();
  const schools = [];
  for (const record of found) {
    const id = schoolIdOf(record);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    schools.push(record);
  }
  return schools;
}

async function searchSchools(ctx, query, limit, signal) {
  const payload = await callTool(ctx, SEARCH_TOOL, { query, limit }, signal);
  return extractSchools(payload);
}

function schoolIdFromAddress(address) {
  const match = /^school=([a-z0-9][a-z0-9-]{0,99})$/.exec(String(address));
  if (!match) {
    throw errorWithCode('地址必须是 school=<school_id>', 'OBJECT_INVALID_REF');
  }
  return match[1];
}

function describeSchool(record, id) {
  const parts = [cleanText(record.school_name) || id, `school_id=${id}`];
  const place = [cleanText(record.city), cleanText(record.state)].filter(Boolean).join(', ');
  if (place) parts.push(place);

  const facts = [];
  if (record.latest_available_cds_year != null) {
    facts.push(`最新CDS=${record.latest_available_cds_year}`);
  }
  if (record.coverage_status) {
    facts.push(`覆盖状态=${record.coverage_status}`);
  }
  if (record.undergraduate_enrollment != null) {
    facts.push(`本科生=${record.undergraduate_enrollment}`);
  }
  if (facts.length) parts.push(facts.join('，'));
  return parts.join(' | ').replace(/\s+/g, ' ').trim();
}

function normalizeLimit(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return 10;
  return Math.min(Math.max(Math.floor(number), 1), 50);
}

export async function resolve(address, { signal }, ctx) {
  const schoolId = schoolIdFromAddress(address);
  const records = await searchSchools(ctx, schoolId, 10, signal);
  const target = records.find((record) => schoolIdOf(record) === schoolId);
  if (!target) {
    throw errorWithCode(`未找到学校 ${schoolId}`, 'OBJECT_NOT_FOUND');
  }
  return { type: 'school', data: target };
}

export const engine = {
  id: 'gateway.search:quadfile-efd0da32',
  group: 'gateway.search',
  name: 'quadfile-efd0da32',
  displayName: 'Quadfile 美国高校 CDS',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: [
        'Harvard University Common Data Set',
        '麻省理工学院 本科招生 CDS',
        'Notre Dame'
      ]
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const text = String(query ?? '').trim();
        if (!text) {
          return {
            ok: false,
            latencyMs: Date.now() - started,
            error: { kind: 'api', message: '查询不能为空' }
          };
        }

        const limit = normalizeLimit(options?.recallLimit);
        const records = await searchSchools(ctx, text, limit, options?.signal);
        const results = [];
        for (const record of records) {
          const id = schoolIdOf(record);
          if (!id) continue;
          results.push({
            ref: `${ADAPTER_ID}@school=${id}`,
            text: describeSchool(record, id)
          });
        }
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: {
            kind: 'api',
            message: error?.message || '上游搜索失败'
          }
        };
      }
    }
  }
};
