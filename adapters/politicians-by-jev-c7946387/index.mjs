const ADAPTER = 'politicians-by-jev-c7946387';
const ASK_SOURCE = 'jev_ask';
const LIST_SOURCE = 'jev_list';

const NAME_KEYS = ['name', 'fullName', 'full_name', 'displayName', 'label', 'title'];
const NESTED_NAME_KEYS = ['politician', 'person', 'candidate'];
const TOP_KEYS = ['topPick', 'top_pick', 'pick', 'winner', 'champion', 'top', 'best'];
const TOP_ARRAY_KEYS = ['results', 'ranking', 'rankings', 'picks'];
const DETAIL_KEYS = ['score', 'confidence', 'probability', 'percent', 'percentage', 'verdict', 'label', 'rank'];

function codedError(message, code) {
  const err = new Error(message);
  err.code = code;
  return err;
}

function invalidRef(message = '未知或无效的地址') {
  return codedError(message, 'OBJECT_INVALID_REF');
}

function isObject(value) {
  return value !== null && typeof value === 'object';
}

function isTextPart(part) {
  return Boolean(part) && part.type === 'text' && typeof part.text === 'string';
}

function textOfContent(result) {
  if (!Array.isArray(result?.content)) return '';
  for (const part of result.content) {
    if (isTextPart(part)) return part.text;
  }
  return '';
}

function toolErrorText(result) {
  const text = textOfContent(result);
  if (text) return text.slice(0, 300);
  return '工具返回错误';
}

function parseContentText(result) {
  const text = textOfContent(result);
  if (!text) throw codedError('上游响应为空', 'OBJECT_UPSTREAM_ERROR');
  try {
    return JSON.parse(text);
  } catch {
    throw codedError('上游响应不是可解析的 JSON', 'OBJECT_UPSTREAM_ERROR');
  }
}

function readPayload(result) {
  if (!isObject(result)) throw codedError('上游未返回结果', 'OBJECT_UPSTREAM_ERROR');
  if (result.isError) throw codedError('上游调用失败：' + toolErrorText(result), 'OBJECT_UPSTREAM_ERROR');
  if (result.structuredContent != null) return result.structuredContent;
  return parseContentText(result);
}

function slugify(value) {
  return String(value)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function nonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function joinedName(row) {
  if (typeof row.firstName !== 'string' || typeof row.lastName !== 'string') return '';
  return `${row.firstName} ${row.lastName}`.trim();
}

function nameOf(row) {
  if (typeof row === 'string') return row.trim();
  if (!isObject(row)) return '';
  for (const key of NAME_KEYS) {
    const value = row[key];
    if (nonEmptyString(value)) return value.trim();
  }
  return joinedName(row);
}

function candidateArrays(value, depth, out) {
  if (Array.isArray(value)) {
    out.push(value);
    return out;
  }
  if (!isObject(value) || depth >= 3) return out;
  for (const child of Object.values(value)) candidateArrays(child, depth + 1, out);
  return out;
}

function countNamed(rows) {
  let count = 0;
  for (const row of rows) {
    if (nameOf(row)) count += 1;
  }
  return count;
}

function listRows(payload) {
  const arrays = candidateArrays(payload, 0, []);
  let best = [];
  let bestScore = -1;
  for (const rows of arrays) {
    const score = countNamed(rows);
    if (score > bestScore) {
      best = rows;
      bestScore = score;
    }
  }
  if (bestScore <= 0) throw codedError('未找到政治家列表', 'OBJECT_UPSTREAM_ERROR');
  return best;
}

function rawPolitician(row) {
  if (isObject(row)) return row;
  return { name: String(row).trim() };
}

function buildRoster(payload) {
  const rows = listRows(payload);
  const byKey = new Map();
  const list = [];
  for (const row of rows) {
    const name = nameOf(row);
    const slug = slugify(name);
    if (!slug || byKey.has(slug)) continue;
    const item = {
      name,
      slug,
      raw: rawPolitician(row),
      ref: `${ADAPTER}@politician=${slug}`,
    };
    byKey.set(slug, item);
    list.push(item);
  }
  if (list.length === 0) throw codedError('政治家列表为空', 'OBJECT_UPSTREAM_ERROR');
  return { list, byKey };
}

async function rosterFromUpstream(ctx) {
  const result = await ctx.mcp.call(LIST_SOURCE, {});
  return buildRoster(readPayload(result));
}

function matchNested(value, roster) {
  for (const key of NESTED_NAME_KEYS) {
    const name = nameOf(value[key]);
    if (!name) continue;
    const found = roster.byKey.get(slugify(name));
    if (found) return found;
  }
  return null;
}

function matchName(value, roster) {
  const direct = nameOf(value);
  if (direct) {
    const found = roster.byKey.get(slugify(direct));
    if (found) return found;
  }
  if (!isObject(value)) return null;
  return matchNested(value, roster);
}

function shouldVisit(value, depth) {
  return depth <= 8 && isObject(value);
}

function rememberMatch(found, hit, raw) {
  if (!found.has(hit.slug)) found.set(hit.slug, { item: hit, raw });
}

function visitChildren(value, roster, found, nextDepth) {
  const children = Array.isArray(value) ? value : Object.values(value);
  for (const child of children) collectMatches(child, roster, found, nextDepth);
}

function collectMatches(value, roster, found, depth) {
  if (!shouldVisit(value, depth)) return;
  const hit = matchName(value, roster);
  if (hit) rememberMatch(found, hit, value);
  visitChildren(value, roster, found, depth + 1);
}

function findTopInArrays(answer, roster) {
  for (const key of TOP_ARRAY_KEYS) {
    const rows = answer[key];
    if (!Array.isArray(rows) || rows.length === 0) continue;
    const hit = matchName(rows[0], roster);
    if (hit) return hit;
  }
  return null;
}

function findTop(answer, roster) {
  if (!isObject(answer)) return null;
  for (const key of TOP_KEYS) {
    const hit = matchName(answer[key], roster);
    if (hit) return hit;
  }
  return findTopInArrays(answer, roster);
}

function putTopFirst(found, top) {
  if (!top) return [...found.values()];
  const first = found.get(top.slug);
  const rest = [];
  for (const entry of found.values()) {
    if (entry.item.slug !== top.slug) rest.push(entry);
  }
  return first ? [first, ...rest] : rest;
}

function orderedMatches(answer, roster, limit) {
  const found = new Map();
  collectMatches(answer, roster, found, 0);
  const ordered = putTopFirst(found, findTop(answer, roster));
  return ordered.slice(0, limit);
}

function singleLine(text) {
  return String(text).replace(/\s+/g, ' ').trim();
}

function isScalar(value) {
  return typeof value === 'string' || typeof value === 'number';
}

function scalarDetails(raw) {
  const parts = [];
  for (const key of DETAIL_KEYS) {
    const value = raw[key];
    if (isScalar(value)) parts.push(`${key} ${value}`);
  }
  return parts;
}

function matchText(entry, question) {
  const details = scalarDetails(entry.raw);
  const suffix = details.length ? '（' + details.join('，') + '）' : '';
  return singleLine(`Jev 评选：${entry.item.name}${suffix}；问题：${question}`);
}

function fallbackText(answer, question) {
  let body = '';
  try {
    body = JSON.stringify(answer) ?? '';
  } catch {
    body = String(answer);
  }
  return singleLine(`Jev 评选「${question}」：${body}`).slice(0, 800);
}

function modelRef(question) {
  return `${ADAPTER}@model=${encodeURIComponent(question)}`;
}

function resultLimit(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return 8;
  return Math.min(Math.floor(n), 20);
}

function buildResults(answer, question, listResult, limit) {
  const fallback = [{ ref: modelRef(question), text: fallbackText(answer, question) }];
  if (!listResult) return fallback;
  let roster;
  try {
    roster = buildRoster(readPayload(listResult));
  } catch {
    return fallback;
  }
  const matches = orderedMatches(answer, roster, limit);
  if (matches.length === 0) return fallback;
  return matches.map((entry) => ({ ref: entry.item.ref, text: matchText(entry, question) }));
}

function abortError() {
  const err = new Error('搜索已取消');
  err.name = 'AbortError';
  return err;
}

async function withAbort(promise, signal) {
  if (!signal) return promise;
  let onAbort;
  const guard = new Promise((_, reject) => {
    onAbort = () => reject(abortError());
    if (signal.aborted) {
      onAbort();
      return;
    }
    signal.addEventListener('abort', onAbort, { once: true });
  });
  try {
    return await Promise.race([promise, guard]);
  } finally {
    signal.removeEventListener('abort', onAbort);
  }
}

function elapsed(started) {
  return Math.max(0, Date.now() - started);
}

function errorKind(err) {
  if (err?.name === 'AbortError') return 'aborted';
  return 'api';
}

function failure(started, kind, message) {
  return {
    ok: false,
    latencyMs: elapsed(started),
    error: { kind, message: singleLine(message) || '搜索失败' },
  };
}

async function search(query, options, ctx) {
  const started = Date.now();
  const question = singleLine(query);
  if (!question) return failure(started, 'validation', '查询不能为空');
  const signal = options?.signal;
  try {
    if (signal?.aborted) throw abortError();
    const ask = ctx.mcp.call(ASK_SOURCE, { question });
    const list = ctx.mcp.call(LIST_SOURCE, {}).catch(() => null);
    const [askResult, listResult] = await withAbort(Promise.all([ask, list]), signal);
    const answer = readPayload(askResult);
    const results = buildResults(answer, question, listResult, resultLimit(options?.recallLimit));
    return { ok: true, latencyMs: elapsed(started), results };
  } catch (err) {
    return failure(started, errorKind(err), err?.message || '搜索失败');
  }
}

function parseQuestion(encoded) {
  let question = '';
  try {
    question = decodeURIComponent(encoded).trim();
  } catch {
    throw invalidRef('model 地址中的问题编码无效');
  }
  if (!question) throw invalidRef('model 地址缺少问题');
  return question;
}

async function bestEffortLinks(answer, ctx) {
  try {
    const roster = await rosterFromUpstream(ctx);
    const top = findTop(answer, roster);
    if (!top) return null;
    return { topPick: { ref: top.ref, text: top.name } };
  } catch {
    return null;
  }
}

async function resolveModel(encoded, ctx) {
  const question = parseQuestion(encoded);
  const result = await ctx.mcp.call(ASK_SOURCE, { question });
  const data = readPayload(result);
  if (!isObject(data)) throw codedError('上游评选结果格式异常', 'OBJECT_UPSTREAM_ERROR');
  const links = await bestEffortLinks(data, ctx);
  if (links) return { type: 'model', data, links };
  return { type: 'model', data };
}

async function resolvePolitician(slug, ctx) {
  const roster = await rosterFromUpstream(ctx);
  const item = roster.byKey.get(slug);
  if (!item) throw codedError('未找到该政治家', 'OBJECT_NOT_FOUND');
  return { type: 'politician', data: item.raw };
}

async function resolveCollection(ctx) {
  const roster = await rosterFromUpstream(ctx);
  const items = roster.list.map((item) => ({ ref: item.ref, text: item.name }));
  return { type: 'collection', data: { items } };
}

export async function resolve(address, _options, ctx) {
  if (typeof address !== 'string') throw invalidRef();
  if (address === 'collection=all') return resolveCollection(ctx);
  const politician = /^politician=([a-z0-9]+(?:-[a-z0-9]+)*)$/.exec(address);
  if (politician) return resolvePolitician(politician[1], ctx);
  const model = /^model=(.+)$/.exec(address);
  if (model) return resolveModel(model[1], ctx);
  throw invalidRef();
}

export const engine = {
  id: 'gateway.search:politicians-by-jev-c7946387',
  group: 'gateway.search',
  name: 'politicians-by-jev',
  displayName: 'Jev 政治家评选',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['Best president ever', '最有领导力的美国总统是谁'],
    },
  ],
  runtime: { kind: 'search', search },
};
