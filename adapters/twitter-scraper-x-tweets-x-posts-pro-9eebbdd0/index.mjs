const SOURCE = 'scweet_x_actor';
const MAX_SEARCH_ITEMS = 20;
const FOLLOWER_PAGE_SIZE = 50;
const TWEET_ID_RE = /^\d{1,20}$/;
const HANDLE_RE = /^[A-Za-z0-9_]{1,15}$/;
const ROW_KEYS = ['items', 'results', 'rows', 'records', 'datasetItems', 'output', 'data', 'result'];

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function isRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function oneLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function firstString(...values) {
  for (const value of values) {
    if (value !== undefined && value !== null && String(value) !== '') return String(value);
  }
  return '';
}

function nullableString(value) {
  const text = firstString(value);
  return text === '' ? null : text;
}

function numberOrNull(value) {
  if (value === undefined || value === null || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function listOfStrings(value) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item) => item !== undefined && item !== null && String(item) !== '')
    .map((item) => String(item));
}

function isAuthMessage(message) {
  const text = String(message ?? '').toLowerCase();
  return ['oauth', 'unauthorized', 'forbidden', 'sign in', 'sign-in', 'login', 'token', '401', '403', 'authentication', 'credential']
    .some((key) => text.includes(key));
}

function textContent(result) {
  if (!Array.isArray(result?.content)) return '';
  return result.content
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
}

function parseJsonLines(text) {
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (lines.length < 2) return null;
  const parsed = [];
  for (const line of lines) {
    try {
      parsed.push(JSON.parse(line));
    } catch {
      return null;
    }
  }
  return parsed;
}

function parseJsonLoose(text) {
  const trimmed = String(text ?? '').trim();
  if (!trimmed) return null;
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  const candidates = fenced ? [fenced[1].trim(), trimmed] : [trimmed];
  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate);
    } catch {
      continue;
    }
  }
  return parseJsonLines(trimmed);
}

function pickPayload(result) {
  const structured = result?.structuredContent;
  if (structured !== undefined && structured !== null) return structured;
  const text = textContent(result);
  if (!text) return null;
  const parsed = parseJsonLoose(text);
  if (parsed !== null) return parsed;
  throw fail('UPSTREAM_BAD_RESPONSE', '上游返回的文本不是 JSON 数据');
}

function looksLikeRecord(value) {
  return isRecord(value) && (
    'tweet_id' in value ||
    'username' in value ||
    'screen_name' in value ||
    'user_id' in value ||
    ('text' in value && 'user' in value)
  );
}

function locateRows(recurse) {
  if (recurse.depth > 5) return null;
  if (Array.isArray(recurse.payload)) return recurse.payload;
  if (!isRecord(recurse.payload)) return null;
  if (looksLikeRecord(recurse.payload)) return [recurse.payload];
  for (const key of ROW_KEYS) {
    const value = recurse.payload[key];
    if (Array.isArray(value)) return value;
    const nested = locateRows({ payload: value, depth: recurse.depth + 1 });
    if (nested !== null) return nested;
  }
  return null;
}

function extractRows(result) {
  if (result?.isError) throw upstreamResultError(result);
  const payload = pickPayload(result);
  if (payload === null) return [];
  const rows = locateRows({ payload, depth: 0 });
  if (rows === null) throw fail('UPSTREAM_BAD_RESPONSE', '上游响应缺少数据行');
  return rows;
}

function upstreamResultError(result) {
  const message = oneLine(textContent(result)) || '上游 MCP 工具返回错误';
  if (isAuthMessage(message)) return fail('OBJECT_AUTH_REQUIRED', `上游认证失败：${message.slice(0, 300)}`);
  return fail('UPSTREAM_ERROR', `上游读取失败：${message.slice(0, 300)}`);
}

function mapTransportError(error) {
  const message = oneLine(error?.message ?? String(error ?? '')) || '上游调用异常';
  if (isAuthMessage(message)) return fail('OBJECT_AUTH_REQUIRED', `上游认证失败：${message.slice(0, 300)}`);
  return fail('UPSTREAM_ERROR', `上游调用失败：${message.slice(0, 300)}`);
}

async function callActor(ctx, input) {
  let result;
  try {
    result = await ctx.mcp.call(SOURCE, input);
  } catch (error) {
    throw mapTransportError(error);
  }
  return extractRows(result);
}

function normalizePostAuthor(row) {
  const raw = isRecord(row.user) ? row.user : {};
  const username = firstString(raw.screen_name, raw.username, row.author_username);
  return {
    username,
    name: firstString(raw.name, row.author_name),
    followers_count: numberOrNull(raw.followers_count)
  };
}

function normalizeMedia(value) {
  if (!isRecord(value)) return { image_links: [], video_links: [] };
  return {
    image_links: listOfStrings(value.image_links ?? value.images),
    video_links: listOfStrings(value.video_links ?? value.videos)
  };
}

function normalizePostEngagement(row) {
  return {
    likes: numberOrNull(row.likes),
    retweets: numberOrNull(row.retweets),
    comments: numberOrNull(row.comments),
    quotes: numberOrNull(row.quotes),
    bookmarks: numberOrNull(row.bookmarks),
    views: numberOrNull(row.views)
  };
}

function normalizePostMeta(row) {
  return {
    lang: nullableString(row.lang),
    media: normalizeMedia(row.media),
    hashtags: listOfStrings(row.hashtags),
    mentions: listOfStrings(row.mentions),
    urls: listOfStrings(row.urls),
    in_reply_to_tweet_id: nullableString(row.in_reply_to_tweet_id),
    in_reply_to_user: nullableString(row.in_reply_to_user),
    is_quote: Boolean(row.is_quote),
    is_retweet: Boolean(row.is_retweet),
    quoted_tweet: isRecord(row.quoted_tweet) ? row.quoted_tweet : null,
    retweeted_tweet: isRecord(row.retweeted_tweet) ? row.retweeted_tweet : null
  };
}

function normalizePost(row) {
  if (!isRecord(row)) throw fail('UPSTREAM_BAD_RESPONSE', '上游帖子记录不是对象');
  const tweetId = firstString(row.tweet_id, row.tweetId, row.id_str, row.id);
  if (!TWEET_ID_RE.test(tweetId)) throw fail('UPSTREAM_BAD_RESPONSE', '上游帖子记录缺少有效 tweet_id');
  const author = normalizePostAuthor(row);
  const tweetUrl = firstString(row.tweet_url, author.username ? `https://x.com/${author.username}/status/${tweetId}` : '');
  const post = Object.assign(
    {
      tweet_id: tweetId,
      text: firstString(row.text, row.full_text),
      timestamp: firstString(row.timestamp, row.created_at),
      tweet_url: tweetUrl,
      author
    },
    normalizePostEngagement(row),
    normalizePostMeta(row)
  );
  if (row.raw !== undefined) post.raw = row.raw;
  return post;
}

function normalizeUserIdentity(row, username) {
  return {
    user_id: firstString(row.user_id, row.id_str, row.userId),
    username,
    name: firstString(row.name),
    description: firstString(row.description, row.bio),
    profile_image_url: firstString(row.profile_image_url, row.profile_image_url_https),
    verified: Boolean(row.verified),
    blue_verified: Boolean(row.blue_verified),
    identity_verified: Boolean(row.identity_verified),
    protected: Boolean(row.protected)
  };
}

function normalizeUserStats(row) {
  return {
    followers_count: numberOrNull(row.followers_count),
    following_count: numberOrNull(row.following_count),
    statuses_count: numberOrNull(row.statuses_count),
    favourites_count: numberOrNull(row.favourites_count),
    media_count: numberOrNull(row.media_count),
    listed_count: numberOrNull(row.listed_count)
  };
}

function normalizeUserMeta(row) {
  return {
    location: nullableString(row.location),
    created_at: nullableString(row.created_at),
    profile_banner_url: nullableString(row.profile_banner_url),
    url: nullableString(row.url),
    pinned_tweet_ids: listOfStrings(row.pinned_tweet_ids),
    description_urls: listOfStrings(row.description_urls)
  };
}

function normalizeUserRow(row) {
  if (!isRecord(row)) throw fail('UPSTREAM_BAD_RESPONSE', '上游用户记录不是对象');
  const nested = isRecord(row.user) ? row.user : {};
  const username = firstString(row.username, row.screen_name, nested.screen_name, nested.username);
  if (!HANDLE_RE.test(username)) throw fail('UPSTREAM_BAD_RESPONSE', '上游用户记录缺少有效 username');
  const user = Object.assign(
    normalizeUserIdentity(row, username),
    normalizeUserStats(row),
    normalizeUserMeta(row)
  );
  if (row.raw !== undefined) user.raw = row.raw;
  return user;
}

function publicUser(profile) {
  return {
    user_id: profile.user_id,
    username: profile.username,
    name: profile.name,
    description: profile.description,
    profile_image_url: profile.profile_image_url,
    verified: profile.verified,
    blue_verified: profile.blue_verified,
    identity_verified: profile.identity_verified,
    protected: profile.protected
  };
}

function requireHandle(value) {
  if (!HANDLE_RE.test(value)) throw fail('OBJECT_INVALID_REF', 'X 账号 handle 格式无效');
  return value;
}

function requireTweetId(value) {
  if (!TWEET_ID_RE.test(value)) throw fail('OBJECT_INVALID_REF', '帖子 tweet_id 格式无效');
  return value;
}

function profileUrl(handle) {
  return `https://x.com/${handle}`;
}

function tweetUrl(tweetId) {
  return `https://x.com/i/status/${tweetId}`;
}

function findPostRow(rows, tweetId) {
  for (const row of rows) {
    if (!isRecord(row)) continue;
    const rowId = firstString(row.tweet_id, row.tweetId, row.id_str, row.id);
    if (rowId === tweetId) return row;
  }
  return null;
}

function findUserRow(rows, handle) {
  const wanted = handle.toLowerCase();
  for (const row of rows) {
    if (!isRecord(row)) continue;
    const username = firstString(row.username, row.screen_name).toLowerCase();
    if (username === wanted) return row;
  }
  return null;
}

function postLinks(author) {
  if (!HANDLE_RE.test(author.username)) return {};
  return {
    author: {
      ref: `profile=${author.username}`,
      text: `@${author.username}`
    }
  };
}

function profileLinks(handle) {
  return {
    followers: { ref: `follower=${handle}/followers`, text: `@${handle} 的 follow 用户` },
    following: { ref: `follower=${handle}/following`, text: `@${handle} 的 following 用户` },
    user: { ref: `user=${handle}`, text: `@${handle}` }
  };
}

function followerItems(rows) {
  const items = [];
  for (const row of rows) {
    const user = normalizeUserRow(row);
    items.push({
      ref: `user=${user.username}`,
      text: oneLine(`@${user.username} ${user.name}`)
    });
  }
  return items;
}

async function resolvePost(value, ctx) {
  const tweetId = requireTweetId(value);
  const rows = await callActor(ctx, {
    scrape: 'tweets',
    urls: [tweetUrl(tweetId)],
    max_items: 1
  });
  const row = findPostRow(rows, tweetId);
  if (!row) throw fail('OBJECT_NOT_FOUND', `未找到帖子 ${tweetId}`);
  const data = normalizePost(row);
  return { type: 'post', data, links: postLinks(data.author) };
}

async function resolveProfile(value, ctx) {
  const handle = requireHandle(value);
  const rows = await callActor(ctx, {
    scrape: 'user_info',
    urls: [profileUrl(handle)],
    max_items: 1
  });
  const row = findUserRow(rows, handle);
  if (!row) throw fail('OBJECT_NOT_FOUND', `未找到 X 账号 @${handle}`);
  return { type: 'profile', data: normalizeUserRow(row), links: profileLinks(handle) };
}

async function resolveUser(value, ctx) {
  const handle = requireHandle(value);
  const rows = await callActor(ctx, {
    scrape: 'user_info',
    urls: [profileUrl(handle)],
    max_items: 1
  });
  const row = findUserRow(rows, handle);
  if (!row) throw fail('OBJECT_NOT_FOUND', `未找到 X 账号 @${handle}`);
  return {
    type: 'user',
    data: publicUser(normalizeUserRow(row)),
    links: {
      profile: { ref: `profile=${handle}`, text: `@${handle} 的资料` }
    }
  };
}

async function resolveFollower(value, ctx) {
  const match = /^([A-Za-z0-9_]{1,15})\/(followers|following)$/.exec(value);
  if (!match) {
    throw fail('OBJECT_INVALID_REF', '关注关系地址应为 follower=<handle>/<followers|following>');
  }
  const handle = match[1];
  const kind = match[2];
  const rows = await callActor(ctx, {
    scrape: kind,
    urls: [profileUrl(handle)],
    max_items: FOLLOWER_PAGE_SIZE
  });
  return {
    type: 'follower',
    data: { target: handle, kind, items: followerItems(rows) },
    links: {
      target: { ref: `profile=${handle}`, text: `@${handle}` }
    }
  };
}

const RESOLVERS = {
  post: resolvePost,
  profile: resolveProfile,
  user: resolveUser,
  follower: resolveFollower
};

export async function resolve(address, _options, ctx) {
  const match = /^([a-z]+)=(.+)$/.exec(String(address ?? ''));
  if (!match) throw fail('OBJECT_INVALID_REF', '对象地址格式无效');
  const resolver = RESOLVERS[match[1]];
  if (!resolver) throw fail('OBJECT_INVALID_REF', '未知对象类型');
  return resolver(match[2], ctx);
}

function searchLimit(options) {
  const raw = Number(options?.recallLimit);
  if (!Number.isFinite(raw) || raw <= 0) return 10;
  return Math.max(1, Math.min(MAX_SEARCH_ITEMS, Math.floor(raw)));
}

function searchText(post) {
  const author = post.author.username ? `@${post.author.username}` : '未知作者';
  const body = oneLine(post.text) || '(无正文)';
  const url = post.tweet_url ? ` ${post.tweet_url}` : '';
  const text = `${author}: ${body}${url}`;
  if (text.length > 800) return `${text.slice(0, 797)}...`;
  return text;
}

function rowsToResults(rows, limit) {
  const results = [];
  for (const row of rows) {
    if (results.length >= limit) break;
    try {
      const post = normalizePost(row);
      results.push({ ref: `post=${post.tweet_id}`, text: searchText(post) });
    } catch {
      continue;
    }
  }
  if (rows.length > 0 && results.length === 0) {
    throw fail('UPSTREAM_BAD_RESPONSE', '上游搜索结果中没有有效帖子记录');
  }
  return results;
}

function errorMessage(error) {
  const message = oneLine(error?.message ?? String(error ?? ''));
  return (message || '未知错误').slice(0, 500);
}

export const engine = {
  id: 'gateway.search:scweet-x',
  group: 'gateway.search',
  name: 'scweet-x',
  displayName: 'X/Twitter 帖子搜索',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: [
      'bitcoin lang:en since:2026-11-01',
      'AI agents from:OpenAI'
    ]
  }],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const q = oneLine(query);
        if (!q) throw fail('SEARCH_INVALID_QUERY', '搜索词不能为空');
        const limit = searchLimit(options);
        const rows = await callActor(ctx, {
          scrape: 'tweets',
          search_terms: [q],
          search_sort: 'Latest',
          max_items: limit
        });
        const results = rowsToResults(rows, limit);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: errorMessage(error) }
        };
      }
    }
  }
};
