const ADAPTER = 'jumi-games-aa2276cc';
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,63}$/i;

function fail(message, code) {
  return Object.assign(new Error(message), { code });
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function contentText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  return content
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
}

function decodeResult(result) {
  const structured = result?.structuredContent;
  if (isRecord(structured) && Object.keys(structured).length > 0) return structured;
  if (Array.isArray(structured)) return structured;
  const text = contentText(result);
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

async function callTool(ctx, name, args) {
  const result = await ctx.mcp.call(name, args);
  if (result?.isError) {
    const message = contentText(result) || '上游工具返回错误';
    const auth = /auth|unauthor|forbidden|token|api[_-]?key|credential/i.test(message);
    throw fail(message, auth ? 'OBJECT_AUTH_REQUIRED' : 'OBJECT_UPSTREAM_ERROR');
  }
  return decodeResult(result);
}

function asArray(data) {
  if (Array.isArray(data)) return data;
  if (!isRecord(data)) return [];
  for (const key of ['games', 'items', 'results', 'list', 'data']) {
    const value = data[key];
    if (Array.isArray(value)) return value;
    if (!isRecord(value)) continue;
    for (const inner of ['games', 'items', 'results', 'list']) {
      if (Array.isArray(value[inner])) return value[inner];
    }
  }
  return [];
}

function slugOf(game) {
  if (!isRecord(game)) return null;
  for (const key of ['slug', 'id', 'game', 'key', 'name', 'title']) {
    const value = game[key];
    if (typeof value !== 'string') continue;
    if (SLUG_RE.test(value.trim())) return value.trim().toLowerCase();
  }
  return null;
}

function normalizeGame(game) {
  if (typeof game === 'string') {
    return SLUG_RE.test(game) ? { slug: game.toLowerCase(), name: game } : null;
  }
  if (!isRecord(game)) return null;
  const slug = slugOf(game);
  return slug ? { ...game, slug } : null;
}

async function loadGames(ctx) {
  const data = await callTool(ctx, 'list_games', {});
  let list = asArray(data);
  if (list.length === 0 && (typeof data === 'string' || slugOf(data))) list = [data];
  const games = list.map(normalizeGame).filter(Boolean);
  if (games.length === 0) {
    throw fail('上游游戏列表为空或格式无法识别', 'OBJECT_UPSTREAM_ERROR');
  }
  return games;
}

function parseRef(address, type) {
  const raw = String(address || '').trim();
  const prefix = `${type}=`;
  if (!raw.startsWith(prefix)) throw fail('未知地址', 'OBJECT_INVALID_REF');
  const token = raw.slice(prefix.length).trim().toLowerCase();
  if (!SLUG_RE.test(token)) throw fail('地址标识格式不正确', 'OBJECT_INVALID_REF');
  return token;
}

async function resolveGame(address, ctx) {
  const slug = parseRef(address, 'game');
  const games = await loadGames(ctx);
  const game = games.find((item) => item.slug === slug);
  if (!game) throw fail(`未找到游戏：${slug}`, 'OBJECT_NOT_FOUND');
  return { type: 'game', data: game };
}

function answerError(raw) {
  if (!isRecord(raw)) return null;
  if (raw.ok === false) return '上游未能提供答案';
  if (raw.error && raw.answer === undefined) return String(raw.error);
  return null;
}

function normalizeAnswer(raw, slug) {
  if (raw == null) throw fail(`未找到游戏 ${slug} 的答案`, 'OBJECT_NOT_FOUND');
  if (Array.isArray(raw)) {
    if (raw.length === 0) throw fail(`未找到游戏 ${slug} 的答案`, 'OBJECT_NOT_FOUND');
    return { game: slug, answers: raw };
  }
  if (!isRecord(raw)) return { game: slug, answer: raw };
  const error = answerError(raw);
  if (error) throw fail(`未找到游戏 ${slug} 的答案：${error}`, 'OBJECT_NOT_FOUND');
  const data = { ...raw };
  if (!Object.prototype.hasOwnProperty.call(data, 'game')) data.game = slug;
  if (Object.keys(data).length === 1 && !data.answer) {
    throw fail(`未找到游戏 ${slug} 的答案`, 'OBJECT_NOT_FOUND');
  }
  return data;
}

async function resolveAnswer(address, ctx) {
  const slug = parseRef(address, 'answer');
  const games = await loadGames(ctx);
  if (!games.some((item) => item.slug === slug)) {
    throw fail(`未找到游戏：${slug}`, 'OBJECT_NOT_FOUND');
  }
  const raw = await callTool(ctx, 'get_answer', { game: slug });
  const data = normalizeAnswer(raw, slug);
  return {
    type: 'answer',
    data,
    links: {
      game: { ref: `${ADAPTER}@game=${slug}`, text: `游戏 ${slug}` }
    }
  };
}

export async function resolve(address, { signal, version }, ctx) {
  if (String(address || '').startsWith('game=')) return resolveGame(address, ctx);
  if (String(address || '').startsWith('answer=')) return resolveAnswer(address, ctx);
  throw fail('未知地址', 'OBJECT_INVALID_REF');
}

function scoreGame(game, query) {
  const tokens = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return 0;
  const haystack = JSON.stringify(game).toLowerCase();
  let score = 0;
  for (const token of tokens) {
    if (!haystack.includes(token)) return 0;
    score += game.slug.includes(token) ? 2 : 1;
  }
  return game.slug === query.toLowerCase() ? score + 10 : score;
}

function firstText(...values) {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

function searchText(game) {
  const title = firstText(game.title, game.name, game.displayName, game.slug);
  const description = firstText(game.description, game.summary, game.tagline);
  const tags = Array.isArray(game.tags) ? game.tags.filter((t) => typeof t === 'string').join(', ') : '';
  return [title, description, tags, `slug:${game.slug}`]
    .filter(Boolean)
    .join(' | ')
    .replace(/\s+/g, ' ')
    .slice(0, 400);
}

export const engine = {
  id: 'gateway.search:jumi-games-aa2276cc',
  group: 'gateway.search',
  name: 'jumi-games-aa2276cc',
  displayName: 'Jumi Games',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: ['fishing', 'can', 'cat game']
  }],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const q = String(query || '').trim();
        if (!q) {
          return { ok: false, latencyMs: Date.now() - started, error: { kind: 'api', message: '查询不能为空' } };
        }
        const games = await loadGames(ctx);
        const limit = Math.max(1, Math.min(Number(options?.recallLimit) || 10, 50));
        const results = games
          .map((game) => ({ game, score: scoreGame(game, q) }))
          .filter((item) => item.score > 0)
          .sort((a, b) => b.score - a.score)
          .slice(0, limit)
          .map(({ game }) => ({
            ref: `${ADAPTER}@game=${game.slug}`,
            text: searchText(game)
          }));
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: String(error?.message || error).slice(0, 300) }
        };
      }
    }
  }
};
