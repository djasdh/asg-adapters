const ADAPTER_ID = 'drop-36fd7ce4';

const APP_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/;
const DEPLOY_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/;

function objectError(message, code) {
  return Object.assign(new Error(message), { code });
}

function invalidRef(message = '未知的 DROP 对象地址') {
  return objectError(message, 'OBJECT_INVALID_REF');
}

function upstreamError(message, code = 'OBJECT_UPSTREAM_ERROR') {
  return objectError(message, code);
}

function isPlain(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function textOf(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  return content
    .filter((part) => part?.type === 'text')
    .map((part) => part.text ?? '')
    .join('\n')
    .trim();
}

function decodeResult(result) {
  if (result?.structuredContent !== undefined && result?.structuredContent !== null) {
    return result.structuredContent;
  }
  const text = textOf(result);
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function isAuthText(message) {
  return /(unauthor|not authori|forbidden|authenticat|oauth|access token|login|401|403)/i.test(String(message));
}

function isMissingText(message) {
  return /(not found|no such|does not exist|unknown app|no app|找不到)/i.test(String(message));
}

function classifyMessage(message, notFoundCode) {
  if (isAuthText(message)) return 'OBJECT_AUTH_REQUIRED';
  if (isMissingText(message)) return notFoundCode;
  return 'OBJECT_UPSTREAM_ERROR';
}

async function readTool(ctx, tool, args, notFoundCode = 'OBJECT_NOT_FOUND') {
  let result;
  try {
    result = await ctx.mcp.call(tool, args);
  } catch (error) {
    const code = typeof error?.code === 'string' && error.code.startsWith('OBJECT_')
      ? error.code
      : 'OBJECT_UPSTREAM_ERROR';
    throw upstreamError(error?.message || '上游 MCP 调用失败', code);
  }
  if (result?.isError) {
    const message = textOf(result) || '上游工具返回错误';
    throw upstreamError(message, classifyMessage(message, notFoundCode));
  }
  return decodeResult(result);
}

function toRecord(value, base) {
  if (isPlain(value)) return { ...value, ...base };
  if (Array.isArray(value)) return { items: value, ...base };
  return { text: value == null ? '' : String(value), ...base };
}

async function readDeployment(name, ctx) {
  const value = await readTool(ctx, 'app_status', { name }, 'OBJECT_NOT_FOUND');
  if (value == null || value === '' || (typeof value === 'string' && isMissingText(value))) {
    throw upstreamError(`未找到应用 ${name} 的部署状态`, 'OBJECT_NOT_FOUND');
  }
  const data = toRecord(value, { kind: 'deployment', app: name });
  return {
    type: 'deployment',
    data,
    links: {
      log: {
        ref: `${ADAPTER_ID}@log=app:${name}`,
        text: `${name} 的运行日志`
      }
    }
  };
}

async function readRuntimeLog(name, ctx) {
  const value = await readTool(ctx, 'app_logs', { name }, 'OBJECT_NOT_FOUND');
  return {
    type: 'log',
    data: toRecord(value, { kind: 'runtime', app: name }),
    links: {
      deployment: {
        ref: `${ADAPTER_ID}@deployment=${name}`,
        text: `${name} 的部署状态`
      }
    }
  };
}

async function readBuildLog(deployId, ctx) {
  const value = await readTool(ctx, 'get_deploy_logs', { deploy_id: deployId }, 'OBJECT_NOT_FOUND');
  return {
    type: 'log',
    data: toRecord(value, { kind: 'build', deploy_id: deployId })
  };
}

export async function resolve(address, { signal, version } = {}, ctx) {
  void signal;
  void version;

  const deployment = /^deployment=(.+)$/.exec(address);
  if (deployment) {
    const name = deployment[1];
    if (!APP_NAME_RE.test(name)) throw invalidRef('无效的应用名');
    return readDeployment(name, ctx);
  }

  const log = /^log=(app|deploy):(.+)$/.exec(address);
  if (log) {
    const [, stream, id] = log;
    if (stream === 'app') {
      if (!APP_NAME_RE.test(id)) throw invalidRef('无效的应用日志地址');
      return readRuntimeLog(id, ctx);
    }
    if (!DEPLOY_ID_RE.test(id)) throw invalidRef('无效的部署日志地址');
    return readBuildLog(id, ctx);
  }

  throw invalidRef();
}

function stringCandidate(line) {
  const raw = line.trim();
  if (!raw || raw.endsWith(':') || /^no\b/i.test(raw) || /^apps?\s*:/i.test(raw)) return null;

  if (raw.startsWith('{')) {
    try {
      const parsed = JSON.parse(raw);
      if (isPlain(parsed)) return candidateFrom(parsed);
    } catch {
      return null;
    }
  }

  const match = /^(?:[-*]\s+)?([A-Za-z0-9][A-Za-z0-9_-]{0,99})(?=$|[\s·—:(])/.exec(raw);
  if (!match) return null;
  return { name: match[1], text: raw.replace(/\s+/g, ' ') };
}

function candidateFrom(item) {
  if (typeof item === 'string') return stringCandidate(item);
  if (!isPlain(item)) return null;

  const name = item.name ?? item.app ?? item.appName;
  if (typeof name !== 'string' || !APP_NAME_RE.test(name)) return null;

  const parts = [name, item.status, item.url, item.description]
    .filter((part) => typeof part === 'string' && part.trim())
    .map((part) => part.trim().replace(/\s+/g, ' '));
  return { name, text: parts.join(' · ') };
}

function listFrom(value) {
  if (Array.isArray(value)) return value;
  if (!isPlain(value)) return null;

  for (const key of ['apps', 'applications', 'items', 'results', 'data']) {
    const found = value[key];
    if (Array.isArray(found)) return found;
    if (isPlain(found)) {
      const nested = listFrom(found);
      if (nested) return nested;
    }
  }
  return null;
}

function collectCandidates(value) {
  if (typeof value === 'string') {
    return value.split(/\r?\n/).map(candidateFrom).filter(Boolean);
  }
  const list = listFrom(value);
  if (list) return list.map(candidateFrom).filter(Boolean);
  if (isPlain(value) && typeof value.name === 'string') {
    const single = candidateFrom(value);
    return single ? [single] : [];
  }
  return [];
}

function dedupeCandidates(candidates) {
  const unique = new Map();
  for (const candidate of candidates) {
    if (!unique.has(candidate.name)) unique.set(candidate.name, candidate);
  }
  return [...unique.values()];
}

function oneLine(text) {
  return String(text || '').replace(/\s+/g, ' ').trim().slice(0, 500);
}

async function searchDrop(query, options, ctx) {
  const started = Date.now();
  try {
    const value = await readTool(ctx, 'list_apps', {}, 'OBJECT_NOT_FOUND');
    const needle = String(query ?? '').trim().toLowerCase();
    const requested = Number(options?.recallLimit);
    const limit = Number.isFinite(requested) && requested > 0
      ? Math.min(50, Math.floor(requested))
      : 20;

    const candidates = dedupeCandidates(collectCandidates(value));
    const matched = needle
      ? candidates.filter((candidate) => candidate.text.toLowerCase().includes(needle))
      : candidates;

    const results = matched.slice(0, limit).map((candidate) => ({
      ref: `${ADAPTER_ID}@deployment=${candidate.name}`,
      text: oneLine(candidate.text) || candidate.name
    }));

    return { ok: true, latencyMs: Date.now() - started, results };
  } catch (error) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      error: { kind: 'api', message: error?.message || '搜索 DROP 应用失败' }
    };
  }
}

export const engine = {
  id: 'gateway.search:drop-36fd7ce4',
  group: 'gateway.search',
  name: 'drop-36fd7ce4',
  displayName: 'DROP 应用部署',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['myapp', 'running']
    }
  ],
  runtime: {
    kind: 'search',
    search: searchDrop
  }
};
