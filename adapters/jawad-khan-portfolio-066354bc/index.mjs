const ADAPTER = 'jawad-khan-portfolio-066354bc';
const PROFILE_REF = `${ADAPTER}@profile=jawad-khan`;
const PORTFOLIO_REF = `${ADAPTER}@portfolio=projects`;
const INVALID_REF = 'OBJECT_INVALID_REF';
const NOT_FOUND = 'OBJECT_NOT_FOUND';

const fail = (code, message) => Object.assign(new Error(message), { code });
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const oneLine = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();

function textOf(result) {
  const parts = Array.isArray(result?.content) ? result.content : [];
  return parts
    .filter((p) => p && p.type === 'text' && typeof p.text === 'string')
    .map((p) => p.text)
    .join('\n');
}

function parsePayload(result) {
  if (result && result.structuredContent != null) return result.structuredContent;
  const text = textOf(result);
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

async function callUpstream(ctx, source, args, signal) {
  let result;
  try {
    result = await ctx.mcp.call(source, args, signal ? { signal } : undefined);
  } catch (error) {
    throw fail('OBJECT_UNAVAILABLE', error?.message || '上游调用失败');
  }
  if (result?.isError) {
    throw fail('OBJECT_UNAVAILABLE', textOf(result) || '上游工具返回错误');
  }
  const data = parsePayload(result);
  if (data == null) throw fail('OBJECT_UNAVAILABLE', '上游返回为空');
  return data;
}

function pickObject(data, key) {
  if (!isObj(data)) return null;
  if (isObj(data[key])) return data[key];
  if (isObj(data.data)) return isObj(data.data[key]) ? data.data[key] : data.data;
  return data;
}

function arrayFrom(data, keys) {
  if (Array.isArray(data)) return data;
  if (!isObj(data)) return null;
  for (const key of keys) {
    if (Array.isArray(data[key])) return data[key];
  }
  if (isObj(data.data)) return arrayFrom(data.data, keys);
  return null;
}

function slugFrom(item) {
  if (!isObj(item)) return null;
  const raw = item.slug ?? item.id ?? item.key ?? item.projectSlug;
  if (raw != null && String(raw).trim()) return String(raw).trim();
  const url = item.url ?? item.path ?? item.href;
  if (typeof url === 'string') {
    const match = /\/(?:work|projects?)\/([A-Za-z0-9._-]+)/.exec(url);
    if (match) return match[1];
  }
  return null;
}

function titleOf(item, fallback) {
  for (const key of ['title', 'name', 'headline', 'label']) {
    const value = item?.[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return fallback || '未命名项目';
}

function projectEntries(data) {
  const rows = arrayFrom(data, ['projects', 'items', 'work', 'results']);
  if (!rows) return null;
  return rows.filter(isObj);
}

async function resolveProfile(id, signal, ctx) {
  if (id !== 'jawad-khan') throw fail(INVALID_REF, '未知的 profile 地址');
  const raw = await callUpstream(ctx, 'jawadk_get_profile', {}, signal);
  const profile = pickObject(raw, 'profile');
  if (!profile || Object.keys(profile).length === 0) {
    throw fail(NOT_FOUND, '未找到 profile');
  }
  return {
    type: 'profile',
    data: profile,
    links: { portfolio: { ref: PORTFOLIO_REF, text: '项目组合' } }
  };
}

async function resolvePortfolio(id, signal, ctx) {
  if (id !== 'projects') throw fail(INVALID_REF, '未知的 portfolio 地址');
  const raw = await callUpstream(ctx, 'jawadk_list_projects', {}, signal);
  const entries = projectEntries(raw);
  if (!entries) throw fail('OBJECT_UNAVAILABLE', '无法解析项目列表');
  const items = [];
  for (const entry of entries) {
    const slug = slugFrom(entry);
    if (!slug) continue;
    items.push({ ref: `${ADAPTER}@project=${slug}`, text: titleOf(entry, slug) });
  }
  return { type: 'portfolio', data: { items } };
}

async function loadProjectDetail(slug, signal, ctx) {
  try {
    const raw = await callUpstream(ctx, 'jawadk_get_project', { slug }, signal);
    const project = pickObject(raw, 'project');
    if (project && Object.keys(project).length > 0) return project;
  } catch {
    return null;
  }
  return null;
}

async function findProjectInList(slug, signal, ctx) {
  const raw = await callUpstream(ctx, 'jawadk_list_projects', {}, signal);
  const entries = projectEntries(raw);
  if (!entries) throw fail('OBJECT_UNAVAILABLE', '无法解析项目列表');
  return entries.find((entry) => slugFrom(entry) === slug || String(entry.id ?? '') === slug) || null;
}

async function resolveProject(slug, signal, ctx) {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(slug)) {
    throw fail(INVALID_REF, '项目地址格式无效');
  }
  let project = await loadProjectDetail(slug, signal, ctx);
  if (!project) project = await findProjectInList(slug, signal, ctx);
  if (!project) throw fail(NOT_FOUND, '未找到该项目');
  const data = { ...project };
  if (!slugFrom(data)) data.slug = slug;
  return {
    type: 'project',
    data,
    links: { portfolio: { ref: PORTFOLIO_REF, text: '全部项目' } }
  };
}

export async function resolve(address, { signal } = {}, ctx) {
  const match = /^([a-z]+)=([^=]+)$/.exec(String(address ?? ''));
  if (!match) throw fail(INVALID_REF, '未知地址');
  const [, kind, id] = match;
  if (kind === 'profile') return resolveProfile(id, signal, ctx);
  if (kind === 'portfolio') return resolvePortfolio(id, signal, ctx);
  if (kind === 'project') return resolveProject(id, signal, ctx);
  throw fail(INVALID_REF, '未知对象类型');
}

function hitRef(hit) {
  const type = String(hit?.type ?? hit?.kind ?? hit?.category ?? '').toLowerCase();
  if (type.includes('profile')) return PROFILE_REF;
  const url = String(hit?.url ?? hit?.path ?? '');
  const fromUrl = /\/(?:work|projects?)\/([A-Za-z0-9._-]+)/.exec(url);
  if (fromUrl) return `${ADAPTER}@project=${fromUrl[1]}`;
  const slug = slugFrom(hit);
  if (slug && (type.includes('project') || type.includes('work'))) {
    return `${ADAPTER}@project=${slug}`;
  }
  return null;
}

function hitText(hit) {
  const title = oneLine(hit?.title ?? hit?.name ?? '');
  const body = oneLine(hit?.snippet ?? hit?.summary ?? hit?.description ?? hit?.text ?? '');
  const text = [title, body].filter(Boolean).join(' — ');
  return (text || oneLine(hit?.slug) || '搜索结果').slice(0, 600);
}

async function searchUpstream(query, signal, ctx) {
  const raw = await callUpstream(ctx, 'jawadk_search', { query }, signal);
  const rows = arrayFrom(raw, ['results', 'items', 'hits', 'matches']);
  if (!rows) throw fail('OBJECT_UNAVAILABLE', '无法解析搜索结果');
  const results = [];
  for (const hit of rows) {
    if (!isObj(hit)) continue;
    const ref = hitRef(hit);
    if (!ref) continue;
    results.push({ ref, text: hitText(hit) });
  }
  return results;
}

export const engine = {
  id: 'gateway.search:jawad-khan-portfolio-066354bc',
  group: 'gateway.search',
  name: 'portfolio',
  displayName: 'Jawad Khan 作品集',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['Jawad Khan 的 AI 项目', 'RAG 相关经验', 'CircuitVision', '联系方式']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const q = String(query ?? '').trim();
        if (!q) {
          return {
            ok: false,
            latencyMs: Date.now() - started,
            error: { kind: 'validation', message: '查询词不能为空' }
          };
        }
        const results = await searchUpstream(q, options?.signal, ctx);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: error?.message || '搜索失败' }
        };
      }
    }
  }
};
