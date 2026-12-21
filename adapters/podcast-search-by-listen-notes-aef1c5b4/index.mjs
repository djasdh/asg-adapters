const ADAPTER = 'podcast-search-by-listen-notes-aef1c5b4';
const REF_PREFIX = `${ADAPTER}@`;
const ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
const MAX_QUERY_LENGTH = 300;

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function cleanText(value, maxLength = 500) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, maxLength);
}

function plainText(value, maxLength) {
  return cleanText(String(value ?? '').replace(/<[^>]*>/g, ' '), maxLength);
}

function messageForCode(message) {
  const text = String(message || '');
  if (/oauth|unauthori[sz]ed|not authenticated|invalid[ _-]?token|expired[ _-]?token|\b401\b|授权|未登录|令牌/i.test(text)) {
    return 'OBJECT_AUTH_REQUIRED';
  }
  if (/pro\b|enterprise|subscription|quota|plan\b|套餐|配额|权限不足/i.test(text)) {
    return 'OBJECT_ACCESS_RESTRICTED';
  }
  if (/not found|\b404\b|no such|不存在|未找到|找不到/i.test(text)) {
    return 'OBJECT_NOT_FOUND';
  }
  return 'OBJECT_UPSTREAM_ERROR';
}

function errorText(result) {
  if (typeof result?.content === 'string') return result.content.trim();
  const parts = Array.isArray(result?.content)
    ? result.content
      .filter((part) => part && typeof part.text === 'string')
      .map((part) => part.text)
    : [];
  if (parts.length) return parts.join('\n').trim();
  if (typeof result?.message === 'string') return result.message.trim();
  if (typeof result?.error === 'string') return result.error.trim();
  if (typeof result?.error?.message === 'string') return result.error.message.trim();
  return '';
}

function parsePayload(result) {
  if (result?.isError) {
    const message = cleanText(errorText(result), 500) || '上游 MCP 工具返回错误';
    throw fail(messageForCode(message), message);
  }
  const structured = result?.structuredContent;
  if (structured && typeof structured === 'object') return structured;
  const text = errorText(result);
  if (!text) throw fail('OBJECT_INVALID_RESPONSE', '上游未返回可用数据');
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === 'object') return parsed;
  } catch {
    // 非 JSON 文本按原样包装，供文字稿等纯文本响应使用。
  }
  return { text };
}

function callError(error) {
  if (error && typeof error.code === 'string' && error.code.startsWith('OBJECT_')) return error;
  const message = cleanText(error?.message ?? error, 500) || '上游 MCP 调用失败';
  return fail(messageForCode(message), message);
}

async function callTool(source, args, ctx) {
  if (!ctx?.mcp || typeof ctx.mcp.call !== 'function') {
    throw fail('OBJECT_UPSTREAM_ERROR', 'MCP 上下文不可用');
  }
  let result;
  try {
    result = await ctx.mcp.call(source, args);
  } catch (error) {
    throw callError(error);
  }
  return parsePayload(result);
}

function ensureData(data) {
  if (typeof data === 'string') {
    if (!data.trim()) throw fail('OBJECT_NOT_FOUND', '上游未返回可用对象');
    return { text: data };
  }
  if (data == null || typeof data !== 'object') {
    throw fail('OBJECT_NOT_FOUND', '上游未返回可用对象');
  }
  const empty = Array.isArray(data) ? data.length === 0 : Object.keys(data).length === 0;
  if (empty) throw fail('OBJECT_NOT_FOUND', '上游未返回可用对象');
  return data;
}

function safeDecode(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    throw fail('OBJECT_INVALID_REF', '对象地址编码无效');
  }
}

function parseAddress(address) {
  const raw = String(address ?? '');
  const segments = raw.split('&');
  const first = segments[0];
  const equalAt = first.indexOf('=');
  if (equalAt < 1) throw fail('OBJECT_INVALID_REF', '未知的对象地址');
  const key = safeDecode(first.slice(0, equalAt));
  const value = safeDecode(first.slice(equalAt + 1));
  const params = {};
  for (const segment of segments.slice(1)) {
    const at = segment.indexOf('=');
    if (at > 0) params[safeDecode(segment.slice(0, at))] = safeDecode(segment.slice(at + 1));
  }
  return { key, value, params };
}

function ensureId(value) {
  if (!ID_RE.test(value)) throw fail('OBJECT_INVALID_REF', '地址中的对象标识格式无效');
}

function layersOf(data) {
  const layers = [data];
  if (data && typeof data === 'object') {
    if (data.data && typeof data.data === 'object') layers.push(data.data);
    if (data.result && typeof data.result === 'object') layers.push(data.result);
  }
  return layers;
}

function nextCursorFrom(data) {
  for (const layer of layersOf(data)) {
    const cursor = layer?.result_info?.next_cursor ?? layer?.next_cursor;
    if (typeof cursor === 'string' && cursor.length > 0) return cursor;
  }
  return null;
}

function podcastIdFromEpisode(data) {
  const candidates = [
    data?.podcast_id,
    data?.podcast?.id,
    data?.episode?.podcast_id,
    data?.episode?.podcast?.id,
    data?.data?.podcast_id,
    data?.data?.podcast?.id,
    data?.data?.episode?.podcast_id,
    data?.data?.episode?.podcast?.id
  ];
  return candidates.find((value) => typeof value === 'string' && ID_RE.test(value)) || null;
}

function episodeLinks(episodeId, data) {
  const links = {
    transcript: {
      ref: `${REF_PREFIX}transcript=${encodeURIComponent(episodeId)}`,
      text: '查看该单集的发布方文字稿'
    }
  };
  const podcastId = podcastIdFromEpisode(data);
  if (podcastId) {
    links.podcast = {
      ref: `${REF_PREFIX}podcast=${encodeURIComponent(podcastId)}`,
      text: '所属播客'
    };
  }
  return links;
}

function transcriptLinks(episodeId, data) {
  const links = {
    episode: {
      ref: `${REF_PREFIX}episode=${encodeURIComponent(episodeId)}`,
      text: '对应单集'
    }
  };
  const cursor = nextCursorFrom(data);
  if (cursor) {
    links.next = {
      ref: `${REF_PREFIX}transcript=${encodeURIComponent(episodeId)}&cursor=${encodeURIComponent(cursor)}`,
      text: '文字稿的下一页缓存分片'
    };
  }
  return links;
}

async function readObject(source, args, type, ctx, buildLinks) {
  const data = ensureData(await callTool(source, args, ctx));
  const links = buildLinks ? buildLinks(data) : null;
  const output = { type, data };
  if (links && Object.keys(links).length > 0) output.links = links;
  return output;
}

function invalidRef() {
  return fail('OBJECT_INVALID_REF', '未知的对象地址');
}

export async function resolve(address, { signal } = {}, ctx) {
  if (signal?.aborted) throw fail('OBJECT_ABORTED', '请求已取消');
  const parsed = parseAddress(address);
  ensureId(parsed.value);
  if (parsed.key === 'podcast') {
    return readObject('ln_podcast', { podcast_id: parsed.value }, 'podcast', ctx);
  }
  if (parsed.key === 'episode') {
    const id = parsed.value;
    return readObject('ln_episode', { episode_id: id }, 'episode', ctx, (data) => episodeLinks(id, data));
  }
  if (parsed.key === 'transcript') {
    const episodeId = parsed.value;
    const cursor = parsed.params.cursor;
    if (cursor) {
      if (cursor.length > 4096) throw fail('OBJECT_INVALID_REF', '游标格式无效');
      return readObject('ln_result_page', { cursor }, 'transcript', ctx, (data) => transcriptLinks(episodeId, data));
    }
    return readObject(
      'ln_transcript',
      { episode_id: episodeId },
      'transcript',
      ctx,
      (data) => transcriptLinks(episodeId, data)
    );
  }
  throw invalidRef();
}

function normalizeQuery(query) {
  const text = cleanText(query, MAX_QUERY_LENGTH + 1);
  if (!text) throw fail('OBJECT_INVALID_QUERY', '搜索查询不能为空');
  if (text.length > MAX_QUERY_LENGTH) throw fail('OBJECT_INVALID_QUERY', '搜索查询过长');
  return text;
}

function clampLimit(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 5;
  return Math.min(10, Math.max(1, Math.trunc(number)));
}

function searchItems(data) {
  if (Array.isArray(data)) return data;
  if (Array.isArray(data?.results)) return data.results;
  if (Array.isArray(data?.items)) return data.items;
  if (Array.isArray(data?.podcasts)) return data.podcasts;
  if (Array.isArray(data?.episodes)) return data.episodes;
  if (Array.isArray(data?.data?.results)) return data.data.results;
  throw fail('OBJECT_INVALID_RESPONSE', '上游搜索结果格式无效');
}

async function fetchCandidates(kind, query, limit, ctx) {
  const data = await callTool('ln_search', { q: query, type: kind, page_size: limit }, ctx);
  return searchItems(data).map((item) => ({ kind, item }));
}

function candidateText(item, kind) {
  const fallback = kind === 'podcast' ? '未命名播客' : '未命名单集';
  const title = plainText(item?.title ?? item?.name, 160) || fallback;
  const source = plainText(
    item?.publisher ?? item?.podcast?.publisher ?? item?.podcast_title ?? item?.podcast?.title,
    100
  );
  const description = plainText(item?.description ?? item?.summary, 180);
  return cleanText([title, source, description].filter(Boolean).join(' — '), 420);
}

function candidateRecord(entry) {
  const id = typeof entry?.item?.id === 'string' ? entry.item.id : '';
  if (!id || !ID_RE.test(id)) return null;
  const type = entry.kind === 'podcast' ? 'podcast' : 'episode';
  return {
    ref: `${REF_PREFIX}${type}=${encodeURIComponent(id)}`,
    text: candidateText(entry.item, entry.kind)
  };
}

function mergeCandidates(groups, limit) {
  const output = [];
  const seen = new Set();
  for (let index = 0; output.length < limit; index += 1) {
    let hasMore = false;
    for (const group of groups) {
      const entry = group[index];
      if (!entry) continue;
      hasMore = true;
      const record = candidateRecord(entry);
      if (!record || seen.has(record.ref)) continue;
      seen.add(record.ref);
      output.push(record);
      if (output.length >= limit) break;
    }
    if (!hasMore) break;
  }
  return output;
}

async function runSearch(query, options, ctx) {
  const started = Date.now();
  try {
    if (options?.signal?.aborted) throw fail('OBJECT_ABORTED', '请求已取消');
    const q = normalizeQuery(query);
    const limit = clampLimit(options?.recallLimit);
    const groups = await Promise.all([
      fetchCandidates('podcast', q, limit, ctx),
      fetchCandidates('episode', q, limit, ctx)
    ]);
    return {
      ok: true,
      latencyMs: Date.now() - started,
      results: mergeCandidates(groups, limit)
    };
  } catch (error) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      error: {
        kind: 'api',
        message: cleanText(error?.message ?? error, 500) || '搜索失败'
      }
    };
  }
}

export const engine = {
  id: `gateway.search:${ADAPTER}`,
  group: 'gateway.search',
  name: ADAPTER,
  displayName: 'Listen Notes 播客与单集搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: [
        'startup bootstrapping interviews',
        'Cloudflare podcast mentions',
        'Patrick Collison interview'
      ]
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      return runSearch(query, options, ctx);
    }
  }
};
