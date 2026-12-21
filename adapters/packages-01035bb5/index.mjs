const ADAPTER = 'packages-01035bb5';

const AUTH_RE = /(?:\b401\b|\b403\b|unauthori[sz]ed|forbidden|authorization|bearer|invalid (?:api )?(?:key|token)|missing (?:api )?(?:key|token)|authentication)/i;
const NOT_FOUND_RE = /(?:\b404\b|not found|no such|does not exist|unknown package|不存在)/i;

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function resultText(res) {
  if (!res || !Array.isArray(res.content)) return '';
  return res.content
    .map((part) => (part && typeof part.text === 'string' ? part.text : ''))
    .filter(Boolean)
    .join('\n')
    .trim();
}

function upstreamError(res) {
  const text = resultText(res);
  if (AUTH_RE.test(text)) return fail('OBJECT_AUTH_REQUIRED', text || '上游要求认证');
  if (NOT_FOUND_RE.test(text)) return fail('OBJECT_NOT_FOUND', text || '上游未找到对象');
  return fail('UPSTREAM_ERROR', text || '上游返回 isError');
}

function decodeResult(res) {
  if (!res) throw fail('UPSTREAM_ERROR', '上游未返回结果');
  if (res.isError) throw upstreamError(res);
  if (res.structuredContent != null) return res.structuredContent;

  const text = resultText(res);
  if (!text) return {};

  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

function isKnownError(err) {
  return Boolean(err && ['OBJECT_AUTH_REQUIRED', 'OBJECT_NOT_FOUND', 'OBJECT_INVALID_REF'].includes(err.code));
}

function thrownMessage(err, fallback = '上游调用失败') {
  if (err && typeof err.message === 'string' && err.message) return err.message;
  return err ? String(err) : fallback;
}

function normalizeThrown(err) {
  if (isKnownError(err)) return err;
  const message = thrownMessage(err);
  if (AUTH_RE.test(message)) return fail('OBJECT_AUTH_REQUIRED', message);
  if (NOT_FOUND_RE.test(message)) return fail('OBJECT_NOT_FOUND', message);
  return fail('UPSTREAM_ERROR', message);
}

async function invoke(ctx, alias, value, keys) {
  let last;
  for (const key of keys) {
    try {
      return decodeResult(await ctx.mcp.call(alias, { [key]: value }));
    } catch (err) {
      const normalized = normalizeThrown(err);
      if (normalized.code === 'OBJECT_AUTH_REQUIRED' || normalized.code === 'OBJECT_NOT_FOUND') {
        throw normalized;
      }
      last = normalized;
    }
  }
  throw last || fail('UPSTREAM_ERROR', '上游调用失败');
}

function readValue(address, prefix) {
  if (typeof address !== 'string' || !address.startsWith(prefix)) return null;
  let raw = address.slice(prefix.length);
  if (!raw) return '';
  try {
    raw = decodeURIComponent(raw);
  } catch {
    // 保留原始字符，交给上游校验
  }
  return raw.trim();
}

function textField(row, keys) {
  for (const key of keys) {
    if (typeof row[key] === 'string' && row[key].trim()) return row[key].trim();
  }
  return '';
}

function rowTags(row) {
  const tags = [];
  for (const key of ['pipeline_tag', 'library_name', 'task']) {
    if (typeof row[key] === 'string' && row[key].trim()) tags.push(row[key].trim());
  }
  return tags;
}

function rowStats(row) {
  const stats = [];
  if (Number.isFinite(row.downloads)) stats.push(`下载 ${row.downloads}`);
  if (Number.isFinite(row.likes)) stats.push(`赞 ${row.likes}`);
  return stats;
}

function oneLine(value, max = 500) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

function toCandidate(row) {
  if (typeof row === 'string') return row.trim() ? { id: row.trim(), text: oneLine(row) } : null;
  if (!row || typeof row !== 'object') return null;
  const id = textField(row, ['id', 'modelId', 'model_id', 'repoId', 'repo_id', 'name']);
  if (!id) return null;
  return {
    id,
    text: oneLine([id, ...rowTags(row), ...rowStats(row)].join(' · '))
  };
}

function findRows(payload) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') return [];
  for (const key of ['results', 'models', 'items', 'data']) {
    if (Array.isArray(payload[key])) return payload[key];
  }
  return [];
}

function buildSearchResults(payload, limit) {
  const results = [];
  for (const row of findRows(payload)) {
    if (results.length >= limit) break;
    const item = toCandidate(row);
    if (item) results.push({ ref: `${ADAPTER}@model=${item.id}`, text: item.text });
  }
  return results;
}

function parseLimit(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return 10;
  return Math.min(50, Math.floor(n));
}

async function resolvePackage(name, ctx) {
  if (!name) throw fail('OBJECT_INVALID_REF', 'package 地址缺少包名');

  const versions = await invoke(ctx, 'packages_pkg_versions', name, ['name', 'package', 'packageName', 'query']);
  let vulnerabilities = null;
  let vulnerabilitiesError;

  try {
    vulnerabilities = await invoke(ctx, 'packages_pkg_vulns', name, ['name', 'package', 'packageName', 'query']);
  } catch (err) {
    const normalized = normalizeThrown(err);
    if (normalized.code === 'OBJECT_AUTH_REQUIRED') throw normalized;
    vulnerabilitiesError = oneLine(normalized.message, 300);
  }

  const data = { name, versions, vulnerabilities };
  if (vulnerabilitiesError) data.vulnerabilitiesError = vulnerabilitiesError;
  return { type: 'package', data };
}

async function resolveModel(id, ctx) {
  if (!id) throw fail('OBJECT_INVALID_REF', 'model 地址缺少模型 ID');
  const data = await invoke(ctx, 'packages_hf_model', id, [
    'modelId',
    'id',
    'model',
    'name',
    'query',
    'repoId',
    'repo'
  ]);
  return { type: 'model', data };
}

export async function resolve(address, _options, ctx) {
  const packageName = readValue(address, 'package=');
  if (packageName !== null) return resolvePackage(packageName, ctx);

  const modelId = readValue(address, 'model=');
  if (modelId !== null) return resolveModel(modelId, ctx);

  throw fail('OBJECT_INVALID_REF', `不支持的地址: ${address}`);
}

async function searchModels(query, options, ctx) {
  const started = Date.now();
  try {
    const q = oneLine(query, 200);
    if (!q) throw fail('OBJECT_INVALID_REF', '查询不能为空');

    const payload = await invoke(ctx, 'packages_hf_search', q, ['query', 'q', 'search']);
    const results = buildSearchResults(payload, parseLimit(options?.recallLimit));
    return { ok: true, latencyMs: Date.now() - started, results };
  } catch (err) {
    const message = oneLine(thrownMessage(err, '上游搜索失败'), 300);
    return {
      ok: false,
      latencyMs: Date.now() - started,
      error: { kind: 'api', message }
    };
  }
}

export const engine = {
  id: 'gateway.search:packages-01035bb5',
  group: 'gateway.search',
  name: 'packages_hf_models',
  displayName: 'Hugging Face 模型',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['text-generation', 'sentence-transformers', 'image classification']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      return searchModels(query, options, ctx);
    }
  }
};
