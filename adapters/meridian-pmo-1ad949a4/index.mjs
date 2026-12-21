const ADAPTER = 'meridian-pmo-1ad949a4';
const PROJECT_TOOL = 'list_projects';
const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 50;

function codedError(message, code) {
  return Object.assign(new Error(message), { code });
}

function oneLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function messageOf(error) {
  return oneLine(error?.message ?? error) || '未知错误';
}

function toolErrorMessage(result) {
  const parts = Array.isArray(result?.content) ? result.content : [];
  const text = parts
    .map((part) => (typeof part?.text === 'string' ? part.text : ''))
    .join(' ')
    .trim();
  return oneLine(text) || 'Meridian MCP 返回错误';
}

function payloadOf(result) {
  if (result?.isError) throw new Error(toolErrorMessage(result));
  if (result?.structuredContent != null) return result.structuredContent;
  const parts = Array.isArray(result?.content) ? result.content : [];
  const first = parts.find((part) => typeof part?.text === 'string');
  if (!first) throw new Error('Meridian MCP 未返回可解析内容');
  try {
    return JSON.parse(first.text);
  } catch {
    throw new Error('Meridian MCP 返回了非 JSON 内容');
  }
}

function collectionFrom(value, depth = 0) {
  if (Array.isArray(value)) return value;
  if (!value || typeof value !== 'object' || depth > 2) return null;
  for (const key of ['projects', 'items', 'data', 'results', 'records']) {
    const found = collectionFrom(value[key], depth + 1);
    if (found) return found;
  }
  return null;
}

function projectsFrom(payload) {
  const rows = collectionFrom(payload);
  if (!rows) throw new Error('Meridian MCP 项目列表格式无法识别');
  return rows;
}

function hasText(value) {
  return (
    (typeof value === 'string' && value.trim() !== '') ||
    (typeof value === 'number' && Number.isFinite(value))
  );
}

function pickText(row, keys) {
  for (const key of keys) {
    const value = row?.[key];
    if (hasText(value)) return String(value).trim();
  }
  return '';
}

function toCandidate(row) {
  if (!row || typeof row !== 'object' || Array.isArray(row)) return null;
  const id = pickText(row, ['id', 'projectId', 'project_id', 'uuid', 'key', 'slug']);
  if (!id) return null;
  const name = pickText(row, ['name', 'title', 'projectName', 'project_name', 'key']);
  return {
    id,
    name: name || id,
    description: pickText(row, ['description', 'summary']),
    raw: row,
  };
}

function candidatesFrom(payload) {
  return projectsFrom(payload)
    .map(toCandidate)
    .filter((item) => item !== null);
}

function makeRef(id) {
  return `${ADAPTER}@project=${encodeURIComponent(id)}`;
}

function projectText(candidate) {
  const parts = [candidate.name, candidate.id];
  if (candidate.description) parts.push(candidate.description);
  return oneLine(parts.join(' | '));
}

function limitOf(options) {
  const raw = Number(options?.recallLimit);
  if (!Number.isFinite(raw) || raw <= 0) return DEFAULT_LIMIT;
  return Math.min(Math.floor(raw), MAX_LIMIT);
}

function matches(candidate, query) {
  const haystack = `${candidate.id} ${candidate.name} ${candidate.description}`.toLowerCase();
  return query.split(/\s+/).every((term) => haystack.includes(term));
}

function isAuthFailure(message) {
  return /unauth|forbidden|token|oauth|401|403|sign.?in/i.test(message);
}

function upstreamReadError(error) {
  if (error?.code === 'OBJECT_AUTH_REQUIRED') return error;
  const message = messageOf(error);
  if (isAuthFailure(message)) {
    return codedError(`Meridian 需要有效凭据：${message}`, 'OBJECT_AUTH_REQUIRED');
  }
  return codedError(`读取 Meridian 项目失败：${message}`, 'OBJECT_READ_FAILED');
}

async function readProjects(ctx, signal) {
  const result = await ctx.mcp.call(PROJECT_TOOL, {}, { signal });
  return candidatesFrom(payloadOf(result));
}

export const engine = {
  id: 'gateway.search:meridian-pmo-1ad949a4',
  group: 'gateway.search',
  name: 'meridian-pmo-1ad949a4',
  displayName: 'Meridian PMO 项目',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['客户门户 改版', 'website redesign'],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const q = oneLine(query).toLowerCase();
        if (!q) {
          return {
            ok: false,
            latencyMs: Date.now() - started,
            error: { kind: 'api', message: '查询不能为空' },
          };
        }
        const candidates = await readProjects(ctx, options?.signal);
        const results = candidates
          .filter((item) => matches(item, q))
          .slice(0, limitOf(options))
          .map((item) => ({ ref: makeRef(item.id), text: projectText(item) }));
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

export async function resolve(address, options, ctx) {
  const match = /^project=(.+)$/.exec(String(address ?? ''));
  if (!match) throw codedError('未知项目地址', 'OBJECT_INVALID_REF');

  let id;
  try {
    id = decodeURIComponent(match[1]).trim();
  } catch {
    throw codedError('项目标识编码无效', 'OBJECT_INVALID_REF');
  }
  if (!id) throw codedError('项目标识不能为空', 'OBJECT_INVALID_REF');

  let candidates;
  try {
    candidates = await readProjects(ctx, options?.signal);
  } catch (error) {
    throw upstreamReadError(error);
  }

  const found = candidates.find((item) => item.id === id);
  if (!found) throw codedError(`未找到项目 ${id}`, 'OBJECT_NOT_FOUND');

  return { type: 'project', data: found.raw };
}
