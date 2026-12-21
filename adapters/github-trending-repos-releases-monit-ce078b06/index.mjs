const TOOL = 'kesar_chen--github-trending-releases-monitor';
const RELEASE_RE = /^release=([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)@([^\s@]+)$/;
const LIST_RE = /^releases=([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)$/;

function makeError(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function textParts(result) {
  if (!Array.isArray(result?.content)) return [];
  return result.content
    .map((part) => (part && typeof part.text === 'string' ? part.text : ''))
    .filter((text) => text.trim().length > 0);
}

function upstreamError(result) {
  const text = textParts(result).join(' ').replace(/\s+/g, ' ').trim() || '未知错误';
  if (/auth|unauthor|forbidden|token|401|403/i.test(text)) {
    return makeError(`上游需要有效的 Apify 授权：${text.slice(0, 300)}`, 'OBJECT_AUTH_REQUIRED');
  }
  return makeError(`上游调用失败：${text.slice(0, 300)}`, 'OBJECT_UPSTREAM_ERROR');
}

function tryParse(text) {
  const value = String(text).trim();
  try {
    return JSON.parse(value);
  } catch {}
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(value);
  if (!fenced) return undefined;
  try {
    return JSON.parse(fenced[1].trim());
  } catch {
    return undefined;
  }
}

function readResult(result) {
  if (result?.isError) throw upstreamError(result);
  if (result?.structuredContent !== undefined && result?.structuredContent !== null) {
    return result.structuredContent;
  }
  const parts = textParts(result);
  for (let index = parts.length - 1; index >= 0; index -= 1) {
    const parsed = tryParse(parts[index]);
    if (parsed !== undefined) return parsed;
  }
  throw makeError('上游返回内容无法解析为 JSON', 'OBJECT_UPSTREAM_ERROR');
}

function rowsFrom(payload) {
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload?.items)) return payload.items;
  if (Array.isArray(payload?.data?.items)) return payload.data.items;
  if (payload && typeof payload === 'object' && typeof payload.type === 'string') {
    return [payload];
  }
  throw makeError('上游返回结构中没有 Release 行', 'OBJECT_UPSTREAM_ERROR');
}

function sameRepo(actual, expected) {
  return String(actual || '').toLowerCase() === expected.toLowerCase();
}

async function actorRows(ctx, repo, maxReleases) {
  const result = await ctx.mcp.call(TOOL, {
    repos: [repo],
    includeTrending: false,
    includeReleases: true,
    maxReleasesPerRepo: maxReleases,
    excludePrereleases: false,
    onlyNew: false
  });
  const rows = rowsFrom(readResult(result));
  return rows.filter((row) => (
    row
    && row.type === 'release'
    && typeof row.tagName === 'string'
    && row.tagName.length > 0
    && sameRepo(row.fullName, repo)
  ));
}

function releaseText(row) {
  const notes = String(row.releaseNotes || '').replace(/\s+/g, ' ').slice(0, 300);
  return [row.fullName, row.tagName, row.releaseTitle, notes].filter(Boolean).join(' · ');
}

async function readRelease(address, ctx) {
  const match = RELEASE_RE.exec(address);
  if (!match) {
    throw makeError('Release 地址格式应为 release=<owner>/<repo>@<tag>', 'OBJECT_INVALID_REF');
  }
  const repo = match[1];
  const tag = match[2];
  const rows = await actorRows(ctx, repo, tag === 'latest' ? 1 : 20);
  const row = tag === 'latest' ? rows[0] : rows.find((item) => item.tagName === tag);
  if (!row) {
    throw makeError(`未找到 Release：${repo}@${tag}`, 'OBJECT_NOT_FOUND');
  }
  return {
    type: 'release',
    data: { ...row, ref: `release=${repo}@${row.tagName}` }
  };
}

async function readReleases(address, ctx) {
  const match = LIST_RE.exec(address);
  if (!match) {
    throw makeError('Release 集合地址格式应为 releases=<owner>/<repo>', 'OBJECT_INVALID_REF');
  }
  const repo = match[1];
  const rows = await actorRows(ctx, repo, 20);
  const items = rows.map((row) => ({
    ref: `release=${repo}@${row.tagName}`,
    text: releaseText(row)
  }));
  return {
    type: 'releases',
    data: { repository: repo, count: items.length, items }
  };
}

export async function resolve(address, _options, ctx) {
  if (typeof address !== 'string') {
    throw makeError('未知地址', 'OBJECT_INVALID_REF');
  }
  if (address.startsWith('release=')) return readRelease(address, ctx);
  if (address.startsWith('releases=')) return readReleases(address, ctx);
  throw makeError('未知地址', 'OBJECT_INVALID_REF');
}
