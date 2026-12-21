const ADAPTER_ID = 'shipchime-be33d715';
const MAX_SEARCH_PAGES = 20;
const MAX_LOOKUP_PAGES = 100;
const DEFAULT_RECALL = 10;
const MAX_RECALL = 50;
const SEARCH_TEXT_LIMIT = 400;

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function str(value) {
  return typeof value === 'string' ? value : '';
}

function oneLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function validId(value) {
  return (typeof value === 'string' && value.length > 0) ||
    (typeof value === 'number' && Number.isFinite(value));
}

function messageOf(error, fallback) {
  if (error && typeof error.message === 'string' && error.message.trim()) {
    return oneLine(error.message);
  }
  return fallback;
}

function contentText(result) {
  if (!result || !Array.isArray(result.content)) return '';
  return result.content
    .filter((item) => item && item.type === 'text' && typeof item.text === 'string')
    .map((item) => item.text)
    .join('\n');
}

function isAuthError(text) {
  const lower = text.toLowerCase();
  return lower.includes('insufficient_scope') ||
    lower.includes('unauthorized') ||
    lower.includes('authentication') ||
    lower.includes('auth_required');
}

function upstreamFailure(result, name) {
  const text = oneLine(contentText(result) || `${name} 调用失败`);
  if (isAuthError(text)) return fail('OBJECT_AUTH_REQUIRED', text);
  return fail('UPSTREAM_ERROR', text);
}

function parsePayload(result, name) {
  if (isObject(result.structuredContent)) return result.structuredContent;
  const text = contentText(result);
  if (!text) throw fail('UPSTREAM_ERROR', `${name} 返回为空`);
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

async function callTool(ctx, name, args) {
  let result;
  try {
    result = await ctx.mcp.call(name, args);
  } catch (error) {
    throw fail('UPSTREAM_ERROR', messageOf(error, `${name} 调用失败`));
  }
  if (!result) throw fail('UPSTREAM_ERROR', `${name} 无响应`);
  if (result.isError) throw upstreamFailure(result, name);
  return parsePayload(result, name);
}

function pickArray(object, keys) {
  if (!isObject(object)) return null;
  for (const key of keys) {
    if (Array.isArray(object[key])) return object[key];
  }
  return null;
}

function itemsOf(payload, field) {
  if (Array.isArray(payload)) return payload;
  const direct = pickArray(payload, [field, 'items']);
  if (direct) return direct;
  const nested = pickArray(payload && payload.data, [field, 'items']);
  return nested || [];
}

function cursorFrom(payload) {
  if (!isObject(payload)) return '';
  return str(payload.nextCursor);
}

function nextCursorOf(payload) {
  return cursorFrom(payload) || cursorFrom(payload && payload.data) || '';
}

function unwrapRelease(payload) {
  if (!isObject(payload)) return null;
  if (isObject(payload.release)) return payload.release;
  if (isObject(payload.item)) return payload.item;
  if (isObject(payload.data)) return unwrapRelease(payload.data);
  return payload;
}

function mergeRelease(summary, full) {
  if (!isObject(full)) return summary;
  const merged = Object.assign({}, summary, full);
  if (full.notesTruncated !== true) delete merged.notesTruncated;
  return merged;
}

async function listProjects(ctx) {
  const payload = await callTool(ctx, 'list_projects', {});
  return itemsOf(payload, 'projects');
}

function usableProject(project) {
  return isObject(project) && validId(project.id) && str(project.name);
}

async function findProject(name, ctx) {
  const projects = await listProjects(ctx);
  const matches = projects.filter((project) => isObject(project) && project.name === name);
  if (matches.length === 0) {
    throw fail('OBJECT_NOT_FOUND', `未找到名为「${name}」的项目`);
  }
  if (matches.length !== 1 || !validId(matches[0].id)) {
    throw fail('OBJECT_INVALID_REF', `项目「${name}」无法唯一确定`);
  }
  return matches[0];
}

async function listReleasesPage(projectId, cursor, ctx) {
  const args = { projectId, state: 'published' };
  if (cursor) args.cursor = cursor;
  return callTool(ctx, 'changelog_list_releases', args);
}

async function findReleaseByVersion(projectId, version, ctx) {
  let cursor = '';
  const seen = new Set();
  for (let pages = 0; pages < MAX_LOOKUP_PAGES; pages += 1) {
    const payload = await listReleasesPage(projectId, cursor, ctx);
    const releases = itemsOf(payload, 'releases');
    const matches = releases.filter((release) => isObject(release) && release.version === version);
    if (matches.length === 1) return matches[0];
    if (matches.length > 1) {
      throw fail('OBJECT_INVALID_REF', `版本「${version}」不唯一`);
    }
    cursor = nextCursorOf(payload);
    if (!cursor || seen.has(cursor)) break;
    seen.add(cursor);
  }
  throw fail('OBJECT_NOT_FOUND', `未找到已发布的版本「${version}」`);
}

async function completeRelease(release, ctx) {
  if (release.notesTruncated !== true) return release;
  if (!validId(release.id)) {
    throw fail('UPSTREAM_ERROR', '发布记录标记为说明已截断，但缺少 releaseId');
  }
  const payload = await callTool(ctx, 'changelog_get_release', { releaseId: release.id });
  return mergeRelease(release, unwrapRelease(payload));
}

function releaseRef(projectName, version) {
  const project = encodeURIComponent(projectName);
  const release = encodeURIComponent(version);
  return `${ADAPTER_ID}@release=projects/${project}/releases/${release}`;
}

function collectionRef(projectName, cursor) {
  let ref = `${ADAPTER_ID}@release=projects/${encodeURIComponent(projectName)}`;
  if (cursor) ref += `?cursor=${encodeURIComponent(cursor)}`;
  return ref;
}

function singleData(project, release, version) {
  return Object.assign({}, release, {
    ref: releaseRef(project.name, str(release.version) || version),
    project: { id: project.id, name: project.name }
  });
}

function releaseItem(project, release) {
  const version = str(release.version);
  if (!version) return null;
  const title = str(release.title);
  const publishedAt = str(release.publishedAt);
  const item = {
    ref: releaseRef(project.name, version),
    text: oneLine([project.name, version, title].filter(Boolean).join(' — ')),
    version
  };
  if (title) item.title = title;
  if (publishedAt) item.publishedAt = publishedAt;
  return item;
}

async function readCollection(project, cursor, ctx) {
  const payload = await listReleasesPage(project.id, cursor, ctx);
  const releases = itemsOf(payload, 'releases');
  const items = [];
  for (const release of releases) {
    if (!isObject(release)) continue;
    const item = releaseItem(project, release);
    if (item) items.push(item);
  }
  const result = {
    type: 'release',
    data: {
      project: { id: project.id, name: project.name },
      items
    }
  };
  const next = nextCursorOf(payload);
  if (next) {
    result.links = {
      next: { ref: collectionRef(project.name, next), text: '下一页' }
    };
  }
  return result;
}

async function readSingle(project, version, ctx) {
  const summary = await findReleaseByVersion(project.id, version, ctx);
  const release = await completeRelease(summary, ctx);
  return { type: 'release', data: singleData(project, release, version) };
}

function decodePart(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    throw fail('OBJECT_INVALID_REF', '地址中的百分号编码无效');
  }
}

function isAllowedParam(key) {
  return key === 'cursor' || key === 'state';
}

function parseCursor(query) {
  if (!query) return '';
  const params = new URLSearchParams(query);
  if (!Array.from(params.keys()).every(isAllowedParam)) {
    throw fail('OBJECT_INVALID_REF', '集合地址仅支持 cursor 和 state=published 参数');
  }
  const state = params.get('state');
  if (state && state !== 'published') {
    throw fail('OBJECT_INVALID_REF', '当前仅支持 state=published');
  }
  return params.get('cursor') || '';
}

function parseAddress(address) {
  const match = /^release=projects\/([^/?#]+)(?:\/releases\/([^/?#]+))?(\?[^#]*)?$/.exec(address);
  if (!match) throw fail('OBJECT_INVALID_REF', '未知的 release 地址');
  const project = decodePart(match[1]);
  if (!project) throw fail('OBJECT_INVALID_REF', '项目名不能为空');
  if (match[2] === undefined) {
    return { kind: 'collection', project, cursor: parseCursor(match[3]) };
  }
  const version = decodePart(match[2]);
  if (match[3] || !version) {
    throw fail('OBJECT_INVALID_REF', '单个发布地址不能带查询参数，且版本不能为空');
  }
  return { kind: 'single', project, version };
}

export async function resolve(address, meta, ctx) {
  const target = parseAddress(address);
  const project = await findProject(target.project, ctx);
  if (target.kind === 'collection') return readCollection(project, target.cursor, ctx);
  return readSingle(project, target.version, ctx);
}

function recallLimit(options) {
  const raw = Number(options && options.recallLimit);
  if (!Number.isFinite(raw) || raw <= 0) return DEFAULT_RECALL;
  return Math.min(Math.max(Math.floor(raw), 1), MAX_RECALL);
}

function searchTerms(query) {
  return str(query).toLowerCase().split(/\s+/).filter(Boolean);
}

function releaseText(project, release) {
  const parts = [str(project.name)];
  for (const key of ['version', 'title', 'notes', 'summary']) {
    parts.push(str(release[key]));
  }
  if (Array.isArray(release.entries)) {
    for (const entry of release.entries) {
      if (!isObject(entry)) continue;
      for (const key of ['type', 'title', 'body']) {
        parts.push(str(entry[key]));
      }
    }
  }
  return oneLine(parts.join(' ')).toLowerCase();
}

function matchesRelease(project, release, terms) {
  const haystack = releaseText(project, release);
  return terms.every((term) => haystack.includes(term));
}

function entryTitles(release) {
  if (!Array.isArray(release.entries)) return '';
  const titles = [];
  for (const entry of release.entries) {
    if (isObject(entry) && str(entry.title)) titles.push(str(entry.title));
  }
  return titles.join('; ');
}

function toSearchResult(project, release) {
  const version = str(release.version).trim();
  if (!version) return null;
  const heading = oneLine([project.name, version, str(release.title)].filter(Boolean).join(' '));
  const body = oneLine(str(release.notes) || str(release.summary) || entryTitles(release));
  let text = heading;
  if (body) text += ` — ${body}`;
  return {
    ref: releaseRef(project.name, version),
    text: text.slice(0, SEARCH_TEXT_LIMIT)
  };
}

function addMatches(project, releases, terms, limit, found) {
  for (const release of releases) {
    if (found.length >= limit) return;
    if (!isObject(release)) continue;
    if (!matchesRelease(project, release, terms)) continue;
    const item = toSearchResult(project, release);
    if (item) found.push(item);
  }
}

async function collectProjectMatches(project, terms, limit, ctx, found) {
  let cursor = '';
  const seen = new Set();
  let pages = 0;
  while (pages < MAX_SEARCH_PAGES && found.length < limit) {
    pages += 1;
    const payload = await listReleasesPage(project.id, cursor, ctx);
    addMatches(project, itemsOf(payload, 'releases'), terms, limit, found);
    cursor = nextCursorOf(payload);
    if (!cursor || seen.has(cursor)) break;
    seen.add(cursor);
  }
}

async function searchReleases(query, options, ctx) {
  const terms = searchTerms(query);
  if (terms.length === 0) throw new Error('搜索词不能为空');
  const limit = recallLimit(options);
  const projects = await listProjects(ctx);
  const found = [];
  for (const project of projects) {
    if (found.length >= limit) break;
    if (!usableProject(project)) continue;
    await collectProjectMatches(project, terms, limit, ctx, found);
  }
  return found.slice(0, limit);
}

export const engine = {
  id: 'gateway.search:shipchime',
  group: 'gateway.search',
  name: 'shipchime',
  displayName: 'ShipChime',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['dark mode', '2.4.0', 'CSV export']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const results = await searchReleases(query, options, ctx);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: messageOf(error, '搜索失败') }
        };
      }
    }
  }
};
