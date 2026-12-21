const ADAPTER_ID = 'the-veil-press-breaking-news-and-des-b162da63';
const SEARCH_TOOL = 'veilpress_search_stories';
const GET_TOOL = 'veilpress_get_story';

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function contentText(result) {
  const part = Array.isArray(result?.content)
    ? result.content.find((item) => item?.type === 'text' && typeof item.text === 'string')
    : undefined;
  return part?.text ?? '';
}

function parseJsonText(result) {
  const text = contentText(result);
  if (!text) throw new Error('上游未返回文本内容');
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('上游文本内容不是合法 JSON');
  }
}

function unwrap(result) {
  if (result?.isError) {
    const message = contentText(result).trim() || '上游工具返回错误';
    const code = /not found|no story|unknown slug/i.test(message) ? 'OBJECT_NOT_FOUND' : 'UPSTREAM_ERROR';
    throw fail(code, message);
  }
  const payload = result?.structuredContent ?? parseJsonText(result);
  if (payload == null) throw fail('UPSTREAM_ERROR', '上游返回空结果');
  return payload;
}

function storyFrom(payload) {
  if (isObject(payload?.story)) return { ...payload, ...payload.story };
  if (isObject(payload?.data)) {
    const data = payload.data;
    return isObject(data.story) ? { ...payload, ...data, ...data.story } : { ...payload, ...data };
  }
  return payload;
}

function listFrom(payload) {
  if (Array.isArray(payload)) return payload;
  if (!isObject(payload)) return [];
  const direct = ['results', 'stories', 'items', 'matches'].find((key) => Array.isArray(payload[key]));
  if (direct) return payload[direct];
  for (const key of ['data', 'result']) {
    const list = listFrom(payload[key]);
    if (list.length) return list;
  }
  return [];
}

function storyId(story) {
  if (!isObject(story)) return '';
  const value = [story.url, story.slug].find((candidate) => typeof candidate === 'string' && candidate.trim());
  return value ? value.trim() : '';
}

function encodeId(id) {
  return encodeURIComponent(String(id));
}

function newsRef(id) {
  return `${ADAPTER_ID}@news=${encodeId(id)}`;
}

function citationRef(id) {
  return `${ADAPTER_ID}@citation=${encodeId(id)}`;
}

function parseAddress(address) {
  const match = /^(news|citation)=(.+)$/.exec(address);
  if (!match) throw fail('OBJECT_INVALID_REF', '地址应为 news=<标识> 或 citation=<标识>');
  let id;
  try {
    id = decodeURIComponent(match[2]);
  } catch {
    throw fail('OBJECT_INVALID_REF', '地址编码无效');
  }
  if (!id.trim()) throw fail('OBJECT_INVALID_REF', '对象标识为空');
  return { type: match[1], id };
}

async function fetchStory(id, ctx) {
  let result;
  try {
    result = await ctx.mcp.call(GET_TOOL, { slug: id });
  } catch (error) {
    throw fail('UPSTREAM_ERROR', error instanceof Error && error.message ? error.message : '读取文章失败');
  }
  const story = storyFrom(unwrap(result));
  if (!isObject(story)) throw fail('UPSTREAM_ERROR', '上游文章结果不是对象');
  return story;
}

function buildCitation(story) {
  const citeAs = typeof story?.cite_as === 'string' ? story.cite_as.trim() : '';
  if (!citeAs) throw fail('UPSTREAM_ERROR', '文章缺少 cite_as，无法生成引用');
  return { cite_as: citeAs };
}

function newsLinks(id, story) {
  const citeAs = typeof story?.cite_as === 'string' ? story.cite_as.trim() : '';
  if (!citeAs) return null;
  return { citation: { ref: citationRef(id), text: '查看引用信息' } };
}

function newsObject(id, story) {
  const result = { type: 'news', data: story };
  const links = newsLinks(id, story);
  if (links) result.links = links;
  return result;
}

function citationObject(id, story) {
  return {
    type: 'citation',
    data: buildCitation(story),
    links: { news: { ref: newsRef(id), text: '查看文章' } }
  };
}

export async function resolve(address, _options, ctx) {
  const { type, id } = parseAddress(address);
  const story = await fetchStory(id, ctx);
  const canonicalId = storyId(story) || id;
  if (type === 'news') return newsObject(canonicalId, story);
  return citationObject(canonicalId, story);
}

function singleLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function searchResult(story) {
  if (!isObject(story)) return null;
  const id = storyId(story);
  if (!id) return null;
  const text = singleLine([story.cite_as, story.snippet].filter(Boolean).join(' — '));
  if (!text) return null;
  return { ref: newsRef(id), text };
}

function normalizeLimit(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 8;
  return Math.min(25, Math.max(1, Math.trunc(number)));
}

async function search(query, options, ctx) {
  const startedAt = Date.now();
  try {
    const text = singleLine(query);
    if (!text) {
      return { ok: false, latencyMs: Date.now() - startedAt, error: { kind: 'api', message: '查询不能为空' } };
    }
    const limit = normalizeLimit(options?.recallLimit);
    const result = await ctx.mcp.call(SEARCH_TOOL, { query: text, limit });
    const results = listFrom(unwrap(result)).map(searchResult).filter(Boolean);
    return { ok: true, latencyMs: Date.now() - startedAt, results };
  } catch (error) {
    const message = error instanceof Error ? error.message || '搜索失败' : '搜索失败';
    return { ok: false, latencyMs: Date.now() - startedAt, error: { kind: 'api', message } };
  }
}

export const engine = {
  id: 'gateway.search:the-veil-press-breaking-news-and-des-b162da63',
  group: 'gateway.search',
  name: 'the-veil-press',
  displayName: 'The Veil Press 新闻检索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['City of London Corporation', 'Treasury sanctions Iran']
    }
  ],
  runtime: {
    kind: 'search',
    search
  }
};
