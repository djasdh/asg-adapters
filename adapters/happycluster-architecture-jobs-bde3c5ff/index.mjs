const ADAPTER_ID = 'happycluster-architecture-jobs-bde3c5ff';
const TOOL_NAME = 'search_jobs';
const BASE_URL = 'https://www.happycluster.xyz';
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function codedError(message, code) {
  return Object.assign(new Error(message), { code });
}

function messageOf(error) {
  return error instanceof Error ? error.message : String(error);
}

function parseTextResult(result) {
  const text = result?.content?.find?.((part) => part?.type === 'text')?.text;
  if (typeof text !== 'string') throw new Error('上游未返回可解析的搜索内容');
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('上游搜索内容不是 JSON');
  }
}

function errorMessage(result) {
  const text = result?.content?.find?.((part) => part?.type === 'text')?.text;
  return text ? `search_jobs 调用失败: ${text}` : 'search_jobs 调用失败';
}

function extractHits(value, depth = 0) {
  if (Array.isArray(value)) return value.every(isRecord) ? value : null;
  if (!isRecord(value) || depth > 4) return null;
  const priority = ['results', 'jobs', 'items', 'hits', 'data'].map((key) => value[key]);
  const children = [...priority, ...Object.values(value)];
  for (const child of children) {
    const hits = extractHits(child, depth + 1);
    if (hits) return hits;
  }
  return null;
}

async function callJobs(ctx, args) {
  const result = await ctx.mcp.call(TOOL_NAME, args);
  if (result?.isError) throw new Error(errorMessage(result));
  const payload = result?.structuredContent ?? parseTextResult(result);
  const hits = extractHits(payload);
  if (!hits) throw new Error('上游 search_jobs 响应中未找到结果数组');
  return hits;
}

function studioSlug(hit) {
  const raw = isRecord(hit) ? hit.studioUrl : null;
  if (typeof raw !== 'string') return null;
  let pathname;
  try {
    pathname = new URL(raw, BASE_URL).pathname;
  } catch {
    return null;
  }
  const match = /^\/firms\/([^/]+)\/?$/.exec(pathname);
  return match && SLUG_RE.test(match[1]) ? match[1] : null;
}

function hitText(hit) {
  const raw = JSON.stringify(hit);
  return raw.length > 1500 ? `${raw.slice(0, 1497)}...` : raw;
}

function normalizeLimit(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 1) return 10;
  return Math.min(20, Math.trunc(number));
}

export async function resolve(address, _options, ctx) {
  const match = /^studio=(.+)$/.exec(address);
  const slug = match?.[1];
  if (!slug || !SLUG_RE.test(slug)) {
    throw codedError('未知的事务所地址', 'OBJECT_INVALID_REF');
  }
  const hits = await callJobs(ctx, { studio: slug, limit: 20 });
  const jobs = hits.filter((hit) => studioSlug(hit) === slug);
  if (jobs.length === 0) {
    throw codedError(`未找到事务所在招职位: ${slug}`, 'OBJECT_NOT_FOUND');
  }
  return {
    type: 'studio',
    data: {
      slug,
      studioUrl: `${BASE_URL}/firms/${slug}`,
      jobs,
    },
  };
}

export const engine = {
  id: 'gateway.search:happycluster-architecture-jobs-bde3c5ff',
  group: 'gateway.search',
  name: 'happycluster-architecture-jobs-bde3c5ff',
  displayName: 'HappyCluster 建筑与 BIM 职位',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: [
        'New York mass-timber studios hiring with disclosed pay',
        'London Revit architecture jobs',
        'remote architecture jobs paying at least 90000',
      ],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const text = String(query ?? '').trim();
        if (!text) throw new Error('搜索关键词不能为空');
        const limit = normalizeLimit(options?.recallLimit);
        const hits = await callJobs(ctx, { q: text, limit });
        const results = [];
        for (const hit of hits) {
          const slug = studioSlug(hit);
          if (!slug) continue;
          results.push({
            ref: `${ADAPTER_ID}@studio=${slug}`,
            text: hitText(hit),
          });
        }
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: messageOf(error) },
        };
      }
    },
  },
};
