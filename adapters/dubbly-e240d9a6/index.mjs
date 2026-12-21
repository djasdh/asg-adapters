const ADAPTER_ID = 'dubbly-e240d9a6';
const PREFIX = `${ADAPTER_ID}@`;
const LANGUAGES = new Set(['zh', 'zh-Hant', 'ja', 'ko', 'de', 'fr', 'es', 'it', 'ru', 'ar']);
const EPISODE_PAGE_SIZE = 20;
const TRANSCRIPT_PAGE_SIZE = 120;

const SOURCE_SEARCH = 'dubbly_search_podcasts';
const SOURCE_EPISODES = 'dubbly_list_episodes';
const SOURCE_EPISODE = 'dubbly_get_episode';
const SOURCE_TRANSCRIPT = 'dubbly_get_transcript';

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function ref(address) {
  return PREFIX + address;
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function clip(value, limit) {
  return String(value).slice(0, limit);
}

function oneLine(...parts) {
  return parts.filter(Boolean).join(' · ').replace(/\s+/g, ' ').trim();
}

function tryJson(value) {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function parseMaybeJson(value) {
  if (typeof value !== 'string') return value;
  return tryJson(value) ?? value;
}

function resultText(result) {
  const blocks = Array.isArray(result?.content) ? result.content : [];
  return blocks.filter(block => typeof block?.text === 'string').map(block => block.text).join(' ');
}

function toolFailure(source, result) {
  const detail = resultText(result);
  const notFound = /not[\s_-]*found|no such|unknown|does not exist/i.test(detail);
  const message = `${source} 失败${detail ? '：' + clip(oneLine(detail), 300) : ''}`;
  return fail(notFound ? 'OBJECT_NOT_FOUND' : 'OBJECT_UPSTREAM_ERROR', message);
}

function parsePayload(result) {
  if (result?.structuredContent != null) return parseMaybeJson(result.structuredContent);
  const blocks = Array.isArray(result?.content) ? result.content : [];
  const texts = blocks.filter(block => block?.type === 'text' && typeof block.text === 'string').map(block => block.text);
  if (!texts.length) throw fail('OBJECT_NOT_FOUND', 'Dubbly 未返回可读数据');
  const joined = texts.join('\n');
  const parsed = tryJson(joined) ?? (texts.length === 1 ? tryJson(texts[0]) : null);
  return parsed ?? { text: joined };
}

async function callTool(ctx, source, args) {
  let result;
  try {
    result = await ctx.mcp.call(source, args);
  } catch (err) {
    throw fail('OBJECT_UNAVAILABLE', `无法连接 Dubbly：${clip(oneLine(err?.message || String(err)), 200)}`);
  }
  if (!result) throw fail('OBJECT_UNAVAILABLE', 'Dubbly 未返回结果');
  if (result.isError) throw toolFailure(source, result);
  return parsePayload(result);
}

function pickString(item, keys) {
  if (!isObject(item)) return '';
  for (const key of keys) {
    const value = item[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  }
  return '';
}

function nameOf(value) {
  return typeof value === 'string' ? value.trim() : pickString(value, ['title', 'name']);
}

function episodeIdOf(item) {
  return pickString(item, ['episode_id', 'episodeId']);
}

function podcastIdOf(item) {
  return pickString(item, ['podcast_id', 'podcastId']);
}

function podcastTitle(item) {
  return pickString(item, ['title', 'name', 'podcast_title', 'show_title']) || nameOf(item?.podcast);
}

function showName(item) {
  return pickString(item, ['podcast_title', 'show_title']) || nameOf(item?.podcast) || nameOf(item?.show);
}

function episodeTitle(item) {
  return pickString(item, ['title', 'episode_title', 'name']) || pickString(item?.episode, ['title', 'name']);
}

function labelOf(value) {
  if (typeof value === 'string') return value.trim();
  if (isObject(value)) return pickString(value, ['code', 'language', 'lang', 'name']);
  return '';
}

function labelsOf(value) {
  if (!Array.isArray(value)) return [];
  return value.map(labelOf).filter(Boolean);
}

function episodeLanguages(item) {
  for (const key of ['languages', 'dubbed_languages', 'dubbedLanguages', 'dubs', 'available_languages', 'availableLanguages']) {
    const labels = labelsOf(item?.[key]);
    if (labels.length) return [...new Set(labels)].slice(0, 12);
  }
  return [];
}

function objectArrays(value, depth = 0, out = []) {
  if (depth > 4 || !value || typeof value !== 'object') return out;
  if (Array.isArray(value)) {
    if (value.length) out.push(value);
    return out;
  }
  for (const child of Object.values(value)) objectArrays(child, depth + 1, out);
  return out;
}

function remember(map, id, item) {
  if (id && !map.has(id)) map.set(id, item);
}

function classifySearchItem(item, podcasts, episodes) {
  if (!isObject(item)) return;
  const eid = episodeIdOf(item);
  if (eid) {
    remember(episodes, eid, item);
    return;
  }
  remember(podcasts, podcastIdOf(item), item);
}

function searchResults(data) {
  const podcasts = new Map();
  const episodes = new Map();
  const lists = objectArrays(data);
  for (const list of lists) {
    for (const item of list) classifySearchItem(item, podcasts, episodes);
  }
  return { podcasts: [...podcasts.values()], episodes: [...episodes.values()], sawArray: lists.length > 0 };
}

function podcastSummary(item, title) {
  const id = podcastIdOf(item);
  const description = clip(oneLine(pickString(item, ['description', 'summary'])), 180);
  return oneLine(`播客：${title}`, id ? `ID：${id}` : '', description);
}

function episodeSummary(item, id) {
  const title = episodeTitle(item) || id;
  const show = showName(item);
  const languages = episodeLanguages(item);
  const description = clip(oneLine(pickString(item, ['description', 'summary', 'snippet'])), 160);
  return oneLine(
    `单集：${title}`,
    show && `播客：${show}`,
    languages.length && `配音：${languages.join('/')}`,
    description
  );
}

function searchRows(found, limit) {
  const rows = [];
  for (const item of found.podcasts) {
    const title = podcastTitle(item);
    if (!title) continue;
    rows.push({ ref: ref(podcastAddress(title)), text: podcastSummary(item, title) });
    if (rows.length >= limit) return rows;
  }
  for (const item of found.episodes) {
    const id = episodeIdOf(item);
    if (!id) continue;
    rows.push({ ref: ref(episodeAddress(id)), text: episodeSummary(item, id) });
    if (rows.length >= limit) return rows;
  }
  return rows;
}

function episodeAddress(id) {
  return `episode=${encodeURIComponent(id)}`;
}

function podcastAddress(title, offset = 0) {
  const base = `podcast=${encodeURIComponent(title)}`;
  return offset > 0 ? `${base}?offset=${offset}` : base;
}

function transcriptAddress(id, language = '', offset = 0) {
  const params = [];
  if (language) params.push(`language=${encodeURIComponent(language)}`);
  if (offset > 0) params.push(`offset=${offset}`);
  const base = `transcript=${encodeURIComponent(id)}`;
  return params.length ? `${base}?${params.join('&')}` : base;
}

function splitAddress(address, prefix) {
  const rest = address.slice(prefix.length);
  const cut = rest.indexOf('?');
  return cut < 0 ? [rest, ''] : [rest.slice(0, cut), rest.slice(cut + 1)];
}

function decodeSegment(raw, label) {
  try {
    return decodeURIComponent(raw).trim();
  } catch {
    throw fail('OBJECT_INVALID_REF', `${label}编码无效`);
  }
}

function parseOffset(params) {
  const raw = params.get('offset');
  if (raw == null || raw === '') return 0;
  if (!/^\d{1,6}$/.test(raw)) throw fail('OBJECT_INVALID_REF', 'offset 必须是非负整数');
  return Number(raw);
}

function parseLanguage(raw) {
  if (raw == null || raw === '') return '';
  if (!LANGUAGES.has(raw)) throw fail('OBJECT_INVALID_REF', `不支持的语言：${raw}`);
  return raw;
}

function decodeId(raw) {
  const id = decodeSegment(raw, '对象 ID');
  if (!id || id.length > 200 || !/^[A-Za-z0-9._:-]+$/.test(id)) {
    throw fail('OBJECT_INVALID_REF', '对象 ID 无效');
  }
  return id;
}

function clampLimit(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return 10;
  return Math.min(Math.floor(number), 50);
}

function normalizeTitle(value) {
  return oneLine(value).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function choosePodcast(podcasts, wanted) {
  const query = normalizeTitle(wanted);
  const titled = podcasts
    .map(item => ({ item, title: normalizeTitle(podcastTitle(item)) }))
    .filter(row => row.title);
  const exact = titled.find(row => row.title === query);
  if (exact) return exact.item;
  const partial = titled.find(row => row.title.includes(query) || query.includes(row.title));
  return partial ? partial.item : null;
}

function field(data, containerKey, names) {
  if (!isObject(data)) return undefined;
  const nested = isObject(data[containerKey]) ? data[containerKey] : null;
  const roots = nested ? [data, nested] : [data];
  for (const root of roots) {
    for (const name of names) {
      const value = root[name];
      if (value !== undefined && value !== null) return value;
    }
  }
  return undefined;
}

function explicitNextOffset(data, containerKey) {
  const value = field(data, containerKey, ['next_offset', 'nextOffset', 'next']);
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return value;
  if (typeof value === 'string' && /^\d{1,6}$/.test(value)) return Number(value);
  return null;
}

function nextOffsetOf(data, containerKey, offset, count, pageSize) {
  const flag = field(data, containerKey, ['has_more', 'hasMore']);
  if (flag === false) return null;
  const explicit = explicitNextOffset(data, containerKey);
  if (explicit != null) return explicit;
  if (flag === true) return offset + (count || pageSize);
  return count != null && count >= pageSize ? offset + count : null;
}

function paginationLinks(addressFor, data, containerKey, offset, count, pageSize, nextText, prevText) {
  const links = {};
  const next = nextOffsetOf(data, containerKey, offset, count, pageSize);
  if (next != null) links.next = { ref: ref(addressFor(next)), text: nextText };
  if (offset > 0) links.prev = { ref: ref(addressFor(Math.max(0, offset - pageSize))), text: prevText };
  return links;
}

function episodeCount(data) {
  if (Array.isArray(data)) return data.length;
  const list = field(data, 'podcast', ['episodes', 'items']);
  return Array.isArray(list) ? list.length : null;
}

function transcriptLineCount(data) {
  if (Array.isArray(data)) return data.length;
  const list = field(data, 'transcript', ['lines', 'segments', 'entries', 'items']);
  return Array.isArray(list) ? list.length : null;
}

function attachPodcast(data, podcast) {
  if (Array.isArray(data)) return { podcast, episodes: data };
  if (isObject(data)) return data.podcast ? data : { ...data, podcast };
  return { podcast };
}

function episodePodcastTitle(data) {
  const root = isObject(data?.episode) ? data.episode : data;
  const explicit = pickString(root, ['podcast_title', 'show_title']);
  return explicit || podcastTitle(root?.podcast);
}

async function resolvePodcast(address, ctx) {
  const [rawTitle, query] = splitAddress(address, 'podcast=');
  const title = decodeSegment(rawTitle, '播客标题');
  if (!title || title.length > 200) throw fail('OBJECT_INVALID_REF', '播客标题无效');
  const offset = parseOffset(new URLSearchParams(query));
  const found = searchResults(await callTool(ctx, SOURCE_SEARCH, { query: title }));
  const hit = choosePodcast(found.podcasts, title);
  if (!hit) throw fail('OBJECT_NOT_FOUND', `未找到播客：${oneLine(title)}`);
  const raw = await callTool(ctx, SOURCE_EPISODES, { podcast_id: podcastIdOf(hit), offset });
  const data = attachPodcast(raw, hit);
  const canonical = podcastTitle(hit) || title;
  const links = paginationLinks(
    next => podcastAddress(canonical, next),
    data,
    'podcast',
    offset,
    episodeCount(data),
    EPISODE_PAGE_SIZE,
    '更多单集',
    '上一页单集'
  );
  return { type: 'podcast', data, links };
}

async function resolveEpisode(address, ctx) {
  const id = decodeId(address.slice('episode='.length));
  const data = await callTool(ctx, SOURCE_EPISODE, { episode_id: id });
  const links = {
    transcript: { ref: ref(transcriptAddress(id)), text: '查看双语逐字稿' },
  };
  const show = episodePodcastTitle(data);
  if (show) links.podcast = { ref: ref(podcastAddress(show)), text: '所属播客' };
  return { type: 'episode', data, links };
}

async function resolveTranscript(address, ctx) {
  const [idPart, query] = splitAddress(address, 'transcript=');
  const id = decodeId(idPart);
  const params = new URLSearchParams(query);
  const language = parseLanguage(params.get('language'));
  const offset = parseOffset(params);
  const args = { episode_id: id, offset };
  if (language) args.language = language;
  const data = await callTool(ctx, SOURCE_TRANSCRIPT, args);
  const links = paginationLinks(
    next => transcriptAddress(id, language, next),
    data,
    'transcript',
    offset,
    transcriptLineCount(data),
    TRANSCRIPT_PAGE_SIZE,
    '下一页逐字稿',
    '上一页逐字稿'
  );
  links.episode = { ref: ref(episodeAddress(id)), text: '来源单集' };
  return { type: 'transcript', data, links };
}

export async function resolve(address, options, ctx) {
  if (typeof address !== 'string') throw fail('OBJECT_INVALID_REF', '地址必须是字符串');
  if (address.startsWith('podcast=')) return resolvePodcast(address, ctx);
  if (address.startsWith('episode=')) return resolveEpisode(address, ctx);
  if (address.startsWith('transcript=')) return resolveTranscript(address, ctx);
  throw fail('OBJECT_INVALID_REF', '未知的 Dubbly 对象地址');
}

export const engine = {
  id: 'gateway.search:dubbly-e240d9a6',
  group: 'gateway.search',
  name: 'dubbly',
  displayName: 'Dubbly 播客与单集',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['Lex Fridman', 'Hard Fork AI dating', 'artificial intelligence'],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      const q = typeof query === 'string' ? query.trim() : '';
      if (!q) {
        return { ok: false, latencyMs: 0, error: { kind: 'api', message: '查询不能为空' } };
      }
      try {
        const found = searchResults(await callTool(ctx, SOURCE_SEARCH, { query: q }));
        if (!found.sawArray) throw fail('OBJECT_UPSTREAM_ERROR', '搜索结果中没有可识别的播客或单集列表');
        return {
          ok: true,
          latencyMs: Date.now() - started,
          results: searchRows(found, clampLimit(options?.recallLimit)),
        };
      } catch (err) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: clip(oneLine(err?.message || String(err)), 300) },
        };
      }
    },
  },
};
