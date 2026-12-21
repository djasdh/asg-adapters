const ADAPTER = 'lacuna-research-1ba75bc0';

const KINDS = new Map([
  ['paper', 'paper'],
  ['papers', 'paper'],
  ['article', 'paper'],
  ['articles', 'paper'],
  ['art', 'paper'],
  ['route', 'route'],
  ['routes', 'route'],
  ['direction', 'route'],
  ['directions', 'route'],
  ['research_direction', 'route'],
  ['research_directions', 'route'],
  ['venue', 'venue'],
  ['venues', 'venue'],
  ['conference', 'venue'],
  ['journal', 'venue'],
  ['model', 'model'],
  ['models', 'model'],
  ['hf_model', 'model'],
  ['leaderboard_model', 'model'],
  ['map', 'map'],
  ['maps', 'map'],
  ['research_map', 'map']
]);

const RESULT_KEYS = ['results', 'items', 'hits', 'resources', 'papers', 'data'];

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

function oneLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function clip(value, max = 360) {
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

function contentText(result) {
  if (!Array.isArray(result?.content)) return '';
  return result.content
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
}

function errorCode(message) {
  const text = String(message).toLowerCase();
  if (/401|403|unauthor|forbidden|auth|api key|credential/.test(text)) return 'OBJECT_AUTH_REQUIRED';
  if (/404|not found|no such|unknown|不存在|找不到/.test(text)) return 'OBJECT_NOT_FOUND';
  return 'OBJECT_UPSTREAM_ERROR';
}

function jsonObject(text) {
  try {
    const value = JSON.parse(text);
    return isObject(value) ? value : null;
  } catch {
    return null;
  }
}

function parseResult(result) {
  if (result?.isError) {
    const message = contentText(result) || '上游工具返回错误';
    throw Object.assign(new Error(oneLine(message)), { code: errorCode(message) });
  }
  const text = contentText(result);
  if (isObject(result?.structuredContent)) {
    return { data: result.structuredContent, text };
  }
  if (!text) {
    throw Object.assign(new Error('上游未返回数据'), { code: 'OBJECT_NOT_FOUND' });
  }
  const parsed = jsonObject(text);
  if (parsed) return { data: parsed, text };
  return { data: { content: text }, text };
}

function parseRef(address) {
  const match = /^([a-z_]+)=(.+)$/i.exec(String(address ?? '').trim());
  const kind = match ? KINDS.get(match[1].toLowerCase()) : null;
  if (!kind || !match[2].trim()) {
    throw Object.assign(new Error('未知的 Lacuna 对象地址'), { code: 'OBJECT_INVALID_REF' });
  }
  return { kind, id: match[2].trim() };
}

export async function resolve(address, _options, ctx) {
  const { kind, id } = parseRef(address);
  const args = kind === 'paper' ? { paper_id: id } : { uri: id };
  const tool = kind === 'paper' ? 'lacuna_get_paper' : 'lacuna_get_resource';
  const result = await ctx.mcp.call(tool, args);
  const { data } = parseResult(result);
  return { type: kind, data };
}

function firstValue(object, keys) {
  for (const key of keys) {
    const value = object?.[key];
    if (value !== undefined && value !== null && value !== '') return value;
  }
  return undefined;
}

function subjectOf(item) {
  if (isObject(item?.resource)) return item.resource;
  if (isObject(item?.node)) return item.node;
  return item;
}

function kindOf(item) {
  const raw = firstValue(item, ['type', 'resource_type', 'kind', 'object_type', 'entity_type']);
  return KINDS.get(String(raw ?? '').toLowerCase()) ?? null;
}

function tailOf(value) {
  const text = String(value).trim();
  if (!/^https?:\/\//i.test(text)) return text;
  const path = text.split(/[?#]/)[0].replace(/\/+$/, '');
  return path.split('/').pop() ?? '';
}

function idOf(item) {
  const raw = firstValue(item, ['id', 'resource_id', 'paper_id', 'slug', 'key', 'identifier']);
  if (typeof raw === 'number' && Number.isFinite(raw)) return String(raw);
  if (typeof raw === 'string' && raw.trim()) return tailOf(raw);
  const link = firstValue(item, ['url', 'uri', 'link', 'href']);
  if (typeof link === 'string' && link.trim()) return tailOf(link);
  return null;
}

function refOf(item) {
  const subject = subjectOf(item);
  let kind = kindOf(subject);
  const id = idOf(subject);
  if (!kind && typeof id === 'string' && /^art_[a-z0-9]+$/i.test(id)) kind = 'paper';
  if (!kind || !id) return null;
  return `${kind}=${id}`;
}

function textOf(item) {
  const title = firstValue(item, ['title', 'name', 'label', 'display_name']);
  const body = firstValue(item, ['summary', 'snippet', 'abstract', 'description', 'text', 'content']);
  const parts = [title, body]
    .filter((value) => typeof value === 'string' && value.trim())
    .map(oneLine);
  return clip(parts.join(' — ') || 'Lacuna 检索结果');
}

function resultArray(data) {
  if (Array.isArray(data)) return data;
  const roots = [data, data?.data, data?.result];
  for (const root of roots) {
    if (Array.isArray(root)) return root;
    if (!isObject(root)) continue;
    for (const key of RESULT_KEYS) {
      if (Array.isArray(root[key])) return root[key];
    }
  }
  return [];
}

function parseTextResults(text) {
  const out = [];
  const seen = new Set();
  for (const line of String(text ?? '').split('\n')) {
    const ids = line.match(/art_[a-z0-9]{12,}/gi) ?? [];
    for (const id of ids) {
      const key = id.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        ref: `${ADAPTER}@paper=${id}`,
        text: clip(oneLine(line) || `论文 ${id}`)
      });
    }
  }
  return out;
}

function collectResults(data, text, limit) {
  const out = [];
  for (const item of resultArray(data)) {
    if (!isObject(item)) continue;
    const ref = refOf(item);
    if (ref) out.push({ ref: `${ADAPTER}@${ref}`, text: textOf(item) });
    if (out.length >= limit) break;
  }
  return out.length ? out : parseTextResults(text).slice(0, limit);
}

function limitOf(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 8;
  return Math.min(Math.max(Math.trunc(number), 1), 20);
}

export const engine = {
  id: 'gateway.search:lacuna-research-1ba75bc0',
  group: 'gateway.search',
  name: 'lacuna-research',
  displayName: 'Lacuna Research',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: [
      'FlashAttention 原始论文',
      'retrieval augmented generation recent papers',
      'NeurIPS 2025 best paper'
    ]
  }],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      const term = oneLine(query);
      if (!term) {
        return {
          ok: false,
          latencyMs: 0,
          error: { kind: 'invalid', message: '查询词不能为空' }
        };
      }
      try {
        const limit = limitOf(options?.recallLimit);
        const result = await ctx.mcp.call('lacuna_search', { query: term, limit });
        const parsed = parseResult(result);
        const results = collectResults(parsed.data, parsed.text, limit);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: oneLine(error?.message || '上游搜索失败') }
        };
      }
    }
  }
};
