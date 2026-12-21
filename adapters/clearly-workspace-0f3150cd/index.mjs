const ADAPTER_ID = 'clearly-workspace-0f3150cd';
const WORKSPACE_ROOT = '~';

function codedError(message, code) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function codeFor(message) {
  const text = String(message ?? '').toLowerCase();
  if (/unauthor|forbidden|authenticat|credential|oauth|login|token|401|403/.test(text)) {
    return 'OBJECT_AUTH_REQUIRED';
  }
  if (/not.?found|no such|enoent|missing|404/.test(text)) {
    return 'OBJECT_NOT_FOUND';
  }
  return 'OBJECT_UPSTREAM_ERROR';
}

function resultText(result) {
  const blocks = Array.isArray(result?.content) ? result.content : [];
  return blocks
    .filter((block) => block && block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('\n')
    .trim();
}

function extractPayload(result) {
  const structured = result?.structuredContent;
  if (structured !== undefined && structured !== null && typeof structured === 'object') {
    return structured;
  }
  const text = resultText(result);
  if (text) {
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  }
  const blocks = Array.isArray(result?.content) ? result.content : [];
  return blocks.length ? { blocks } : {};
}

async function callTool(ctx, name, args) {
  let result;
  try {
    result = await ctx.mcp.call(name, args);
  } catch (error) {
    const message = String(error?.message ?? error);
    throw codedError(`Clearly ${name} 调用失败：${message}`, codeFor(message));
  }
  if (!result || result.isError) {
    const message = resultText(result) || `Clearly ${name} 返回工具错误`;
    throw codedError(message, codeFor(message));
  }
  return extractPayload(result);
}

function isWorkspacePath(value) {
  return typeof value === 'string' && value.length > 0 && !/[\u0000-\u001f\u007f]/.test(value);
}

export async function resolve(address, { signal, version }, ctx) {
  const match = /^(workspace|task|music-track)=(.+)$/.exec(String(address ?? '').trim());
  if (!match) {
    throw codedError('未知地址，应为 workspace=~、task=<路径> 或 music-track=<路径>', 'OBJECT_INVALID_REF');
  }
  const type = match[1];
  const value = match[2].trim();

  if (type === 'workspace') {
    if (value !== WORKSPACE_ROOT) {
      throw codedError('工作区对象只支持根地址 workspace=~', 'OBJECT_INVALID_REF');
    }
    const catalog = await callTool(ctx, 'clearly_catalog', {});
    return { type, data: { path: WORKSPACE_ROOT, catalog } };
  }

  if (!isWorkspacePath(value)) {
    throw codedError('工作区路径为空或包含控制字符', 'OBJECT_INVALID_REF');
  }
  const document = await callTool(ctx, 'clearly_read', { path: value });
  return { type, data: { path: value, document } };
}

function singleLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function firstString(object, keys) {
  for (const key of keys) {
    if (typeof object[key] === 'string' && object[key].trim()) {
      return object[key];
    }
  }
  return '';
}

function findList(payload) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') return null;
  for (const key of ['matches', 'results', 'hits', 'items', 'entries', 'files']) {
    if (Array.isArray(payload[key])) return payload[key];
  }
  for (const key of ['data', 'result']) {
    const value = payload[key];
    if (value && typeof value === 'object') {
      const nested = findList(value);
      if (nested) return nested;
    }
  }
  return null;
}

function parseGrepLine(raw) {
  const line = String(raw ?? '').trim();
  const match = /^(.+?):(\d+):\s?(.*)$/.exec(line);
  if (!match) return null;
  const path = match[1].trim();
  return path ? { path, text: `${match[2]}: ${match[3]}` } : null;
}

function isPathLike(value) {
  return /^(?:~\/|\/|[A-Za-z0-9._-]+\/)/.test(value);
}

function entryFromValue(value) {
  if (typeof value === 'string') return parseGrepLine(value);
  if (!value || typeof value !== 'object') return null;
  const path = firstString(value, ['path', 'file', 'uri', 'resource', 'ref']).trim();
  if (!path) return null;
  const number = Number.isInteger(value.line) ? `${value.line}: ` : '';
  const body = firstString(value, ['text', 'preview', 'snippet', 'content', 'match', 'line']);
  return { path, text: `${number}${singleLine(body)}`.trim() };
}

function pushMatch(results, seen, candidate, limit) {
  if (!candidate || results.length >= limit) return;
  const path = String(candidate.path).trim();
  if (!isWorkspacePath(path)) return;
  const ref = `${ADAPTER_ID}@task=${path}`;
  if (seen.has(ref)) return;
  seen.add(ref);
  results.push({ ref, text: singleLine(candidate.text) || path });
}

function collectFromList(list, limit) {
  const results = [];
  const seen = new Set();
  for (const value of list) {
    pushMatch(results, seen, entryFromValue(value), limit);
    if (results.length >= limit) break;
  }
  return results;
}

function parseTextResults(text, limit) {
  const results = [];
  const seen = new Set();
  let currentPath = '';

  for (const rawLine of String(text).split(/\r?\n/)) {
    const line = rawLine.trimEnd();
    const direct = parseGrepLine(line);
    if (direct) {
      pushMatch(results, seen, direct, limit);
      continue;
    }
    const grouped = /^\s+(\d+)[:\-]\s?(.*)$/.exec(line);
    if (grouped && currentPath) {
      pushMatch(results, seen, { path: currentPath, text: `${grouped[1]}: ${grouped[2]}` }, limit);
      continue;
    }
    if (isPathLike(line.trim())) currentPath = line.trim();
  }
  return results;
}

function collectResults(payload, limit) {
  const list = findList(payload);
  if (list) return collectFromList(list, limit);
  if (typeof payload === 'string') return parseTextResults(payload, limit);
  return [];
}

function limitOf(options) {
  const value = Number(options?.recallLimit);
  if (!Number.isFinite(value) || value <= 0) return 10;
  return Math.min(Math.max(Math.floor(value), 1), 50);
}

export const engine = {
  id: 'gateway.search:clearly-workspace-0f3150cd',
  group: 'gateway.search',
  name: 'clearly-workspace-0f3150cd',
  displayName: 'Clearly Workspace 内容搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['pricing decision', '项目交付 决策记录']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      const text = String(query ?? '').trim();
      if (!text) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: '查询不能为空' }
        };
      }
      try {
        const payload = await callTool(ctx, 'clearly_grep', { pattern: text });
        return {
          ok: true,
          latencyMs: Date.now() - started,
          results: collectResults(payload, limitOf(options))
        };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: String(error?.message ?? error) }
        };
      }
    }
  }
};
