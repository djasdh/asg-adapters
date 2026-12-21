const ADAPTER = 'wavehouse-cloud-f9aed31c';
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

function codedError(message, code) {
  return Object.assign(new Error(message), { code });
}

function contentText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  return content
    .map((c) => (c && typeof c.text === 'string' ? c.text : ''))
    .filter((t) => t.length > 0)
    .join('\n')
    .trim();
}

function upstreamError(text) {
  const s = String(text || '').slice(0, 500);
  if (/unauthori[sz]ed|forbidden|401|403|invalid[ _-]?token|missing[ _-]?token|api[ _-]?key/i.test(s)) {
    return codedError(`上游要求认证或凭据无效: ${s}`, 'OBJECT_AUTH_REQUIRED');
  }
  if (/not found|404|no such/i.test(s)) {
    return codedError(`上游未找到对象: ${s}`, 'OBJECT_NOT_FOUND');
  }
  return new Error(`上游调用失败: ${s || '未知错误'}`);
}

function parseTextOrThrow(text) {
  if (!text) throw new Error('上游返回为空');
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

function decodeResult(result) {
  if (!result || typeof result !== 'object') throw new Error('上游返回为空');
  if (result.isError) throw upstreamError(contentText(result));
  if (result.structuredContent && typeof result.structuredContent === 'object') {
    return result.structuredContent;
  }
  return parseTextOrThrow(contentText(result));
}

async function callUpstream(ctx, tool, args) {
  const result = await ctx.mcp.call(tool, args);
  return decodeResult(result);
}

function pickArray(data) {
  if (Array.isArray(data)) return data;
  for (const key of ['projects', 'items', 'data', 'results']) {
    if (Array.isArray(data?.[key])) return data[key];
  }
  return [];
}

function pickObject(data, keys) {
  if (!data || typeof data !== 'object') return null;
  for (const key of keys) {
    const v = data[key];
    if (v && typeof v === 'object' && !Array.isArray(v)) return v;
  }
  return data;
}

function parseAddress(address) {
  const m = /^(project|api)=([^=]+)$/.exec(String(address ?? ''));
  if (!m || !ID_RE.test(m[2])) throw codedError('未知或无效的对象地址', 'OBJECT_INVALID_REF');
  return { kind: m[1], id: m[2] };
}

function projectId(p) {
  const v = p?.id ?? p?.project_id ?? p?.projectId ?? p?.slug ?? p?.name;
  return typeof v === 'string' ? v : '';
}

function projectRef(p) {
  const id = projectId(p);
  return ID_RE.test(id) ? `${ADAPTER}@project=${id}` : null;
}

function oneLine(s, max = 300) {
  return String(s).replace(/\s+/g, ' ').trim().slice(0, max);
}

function projectText(p) {
  const parts = [projectId(p), p?.name, p?.slug, p?.description, p?.status].filter(
    (v) => typeof v === 'string' && v.trim().length > 0,
  );
  return oneLine([...new Set(parts)].join(' · '));
}

function matchesQuery(p, q) {
  const hay = `${projectId(p)} ${p?.name ?? ''} ${p?.slug ?? ''} ${p?.description ?? ''}`.toLowerCase();
  return hay.includes(q.toLowerCase());
}

async function listProjects(ctx, args) {
  const data = await callUpstream(ctx, 'list_projects', args);
  return pickArray(data).filter((x) => x && typeof x === 'object' && !Array.isArray(x));
}

async function fetchProject(ctx, id) {
  const data = await callUpstream(ctx, 'get_project', { project_id: id });
  const obj = pickObject(data, ['project', 'item', 'data']);
  if (!obj || typeof obj !== 'object') throw codedError(`项目不存在: ${id}`, 'OBJECT_NOT_FOUND');
  return obj;
}

async function fetchApiKey(ctx, id) {
  const data = await callUpstream(ctx, 'get_api_key', { api_key_id: id });
  const obj = pickObject(data, ['api_key', 'apiKey', 'key', 'data']);
  if (!obj || typeof obj !== 'object') throw codedError(`API 密钥不存在: ${id}`, 'OBJECT_NOT_FOUND');
  return obj;
}

function apiLinks(data) {
  const candidates = [data?.project_id, data?.projectId, data?.project?.id];
  const pid = candidates.find((v) => typeof v === 'string' && ID_RE.test(v));
  if (!pid) return {};
  return { project: { ref: `${ADAPTER}@project=${pid}`, text: '所属项目' } };
}

export async function resolve(address, _options, ctx) {
  const { kind, id } = parseAddress(address);
  if (kind === 'project') {
    const data = await fetchProject(ctx, id);
    return { type: 'project', data };
  }
  const data = await fetchApiKey(ctx, id);
  return { type: 'api', data, links: apiLinks(data) };
}

function toResults(items, q, limit) {
  const out = [];
  for (const p of items) {
    if (!matchesQuery(p, q)) continue;
    const ref = projectRef(p);
    if (!ref) continue;
    out.push({ ref, text: projectText(p) || ref });
    if (out.length >= limit) break;
  }
  return out;
}

export const engine = {
  id: 'gateway.search:wavehouse-cloud-f9aed31c',
  group: 'gateway.search',
  name: 'wavehouse-cloud-f9aed31c',
  displayName: 'WaveHouse Cloud',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['analytics', 'demo project'],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const q = String(query ?? '').trim();
        if (!q) return { ok: true, latencyMs: Date.now() - started, results: [] };
        const limit =
          Number.isInteger(options?.recallLimit) && options.recallLimit > 0
            ? options.recallLimit
            : 10;
        const items = await listProjects(ctx, { query: q });
        const results = toResults(items, q, limit);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (err) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: err?.message || '搜索失败' },
        };
      }
    },
  },
};
