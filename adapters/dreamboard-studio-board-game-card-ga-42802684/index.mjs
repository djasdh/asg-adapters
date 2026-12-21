const ADAPTER_ID = 'dreamboard-studio-board-game-card-ga-42802684';
const REF_PREFIX = `${ADAPTER_ID}@`;
const TEMPLATE_PREFIX = `${REF_PREFIX}template=`;
const COLLECTION_ADDRESS = 'collection=templates';
const TEMPLATE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const SOURCE_LIST = 'dreamboard_studio_list_templates';
const SOURCE_READ = 'dreamboard_studio_read_template';

function fail(code, message) {
  throw Object.assign(new Error(message), { code });
}

function textOf(result) {
  return (result?.content || [])
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
}

function isAuthMessage(message) {
  return /auth|oauth|login|sign[ -]?in|unauthori[sz]ed|forbidden|\b401\b|\b403\b/i.test(message || '');
}

function upstreamError(result) {
  return new Error(textOf(result) || '上游工具返回错误');
}

function parsePayload(result) {
  if (result?.isError) throw upstreamError(result);
  if (result?.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }
  const text = textOf(result);
  if (!text) fail('OBJECT_INVALID_RESPONSE', '上游未返回内容');
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function findArray(value, depth = 0) {
  if (Array.isArray(value)) return value;
  if (!value || typeof value !== 'object' || depth > 3) return null;
  for (const key of ['templates', 'items', 'results', 'data']) {
    if (value[key] === undefined) continue;
    const found = findArray(value[key], depth + 1);
    if (found) return found;
  }
  return null;
}

function templateEntry(raw) {
  if (typeof raw === 'string') {
    return TEMPLATE_ID_RE.test(raw) ? { id: raw, name: raw, description: '' } : null;
  }
  if (!raw || typeof raw !== 'object') return null;
  const id = raw.template_id ?? raw.id ?? raw.slug ?? raw.key;
  if (typeof id !== 'string' || !TEMPLATE_ID_RE.test(id)) return null;
  const name = typeof raw.name === 'string'
    ? raw.name
    : typeof raw.title === 'string' ? raw.title : id;
  const description = typeof raw.description === 'string'
    ? raw.description
    : typeof raw.summary === 'string' ? raw.summary : '';
  return { id, name, description };
}

function dedupeTemplates(entries) {
  const seen = new Set();
  const templates = [];
  for (const raw of entries) {
    const entry = templateEntry(raw);
    if (!entry || seen.has(entry.id)) continue;
    seen.add(entry.id);
    templates.push(entry);
  }
  return templates;
}

async function listTemplates(ctx) {
  const result = await ctx.mcp.call(SOURCE_LIST, {});
  const payload = parsePayload(result);
  const entries = findArray(payload);
  if (!entries) fail('OBJECT_INVALID_RESPONSE', '模板列表响应格式异常');
  return dedupeTemplates(entries);
}

function templateRef(id) {
  return `${TEMPLATE_PREFIX}${id}`;
}

function toRecords(templates) {
  return templates.map((item) => ({
    ref: templateRef(item.id),
    text: item.name
  }));
}

function mapReadError(error) {
  const message = String(error?.message || '');
  if (isAuthMessage(message)) {
    return Object.assign(new Error('读取模板需要登录授权'), { code: 'OBJECT_AUTH_REQUIRED' });
  }
  if (/not[ _-]?found|unknown|no such|missing|\b404\b/i.test(message)) {
    return Object.assign(new Error('模板不存在'), { code: 'OBJECT_NOT_FOUND' });
  }
  return Object.assign(new Error(message || '读取模板失败'), { code: 'OBJECT_UPSTREAM_ERROR' });
}

async function readTemplate(id, ctx) {
  let payload;
  try {
    const result = await ctx.mcp.call(SOURCE_READ, { template_id: id });
    payload = parsePayload(result);
  } catch (error) {
    throw mapReadError(error);
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    fail('OBJECT_INVALID_RESPONSE', '模板响应格式异常');
  }
  return payload;
}

export async function resolve(address, { signal }, ctx) {
  const value = String(address ?? '');
  if (signal?.aborted) fail('OBJECT_ABORTED', '请求已取消');
  if (value === COLLECTION_ADDRESS) {
    const templates = await listTemplates(ctx);
    return { type: 'collection', data: { items: toRecords(templates) } };
  }
  const match = /^template=([A-Za-z0-9][A-Za-z0-9._-]*)$/.exec(value);
  if (!match) fail('OBJECT_INVALID_REF', '未知地址');
  const data = await readTemplate(match[1], ctx);
  return { type: 'template', data };
}

function scoreTemplates(templates, tokens) {
  const scored = [];
  for (const item of templates) {
    const haystack = `${item.id} ${item.name} ${item.description}`.toLowerCase();
    if (!tokens.every((token) => haystack.includes(token))) continue;
    const score = tokens.reduce((sum, token) => sum + haystack.split(token).length - 1, 0);
    scored.push({ item, score });
  }
  return scored.sort((a, b) => b.score - a.score);
}

function formatResult(item) {
  const suffix = item.description ? ` — ${item.description}` : '';
  return `${item.name} (${item.id})${suffix}`.replace(/\s+/g, ' ').trim();
}

export const engine = {
  id: `gateway.search:${ADAPTER_ID}`,
  group: 'gateway.search',
  name: 'dreamboard-studio-templates',
  displayName: 'Dreamboard Studio 模板',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['creature card game', 'trick-taking deck']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const text = String(query ?? '').trim();
        if (!text) {
          return { ok: false, latencyMs: Date.now() - started, error: { kind: 'api', message: '查询不能为空' } };
        }
        const recall = Number(options?.recallLimit);
        const limit = Math.max(1, Math.min(Number.isFinite(recall) && recall > 0 ? recall : 10, 50));
        const tokens = text.toLowerCase().split(/\s+/).filter(Boolean);
        const templates = await listTemplates(ctx);
        const results = scoreTemplates(templates, tokens)
          .slice(0, limit)
          .map(({ item }) => ({ ref: templateRef(item.id), text: formatResult(item) }));
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        const message = String(error?.message || '搜索失败');
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: isAuthMessage(message) ? 'auth' : 'api', message }
        };
      }
    }
  }
};
