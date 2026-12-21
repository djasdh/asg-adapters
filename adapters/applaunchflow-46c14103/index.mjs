const ADAPTER = 'applaunchflow-46c14103';
const REF_PREFIX = `${ADAPTER}@`;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const AUTH_RE = /oauth|unauthor|401|403|forbidden|token|credential|login|not authorized/i;
const NOT_FOUND_RE = /not[ _-]?found|404|不存在/i;

const RELEASE_KEYS = [
  'versions',
  'version',
  'builds',
  'build',
  'jobs',
  'releases',
  'release',
  'tracks',
  'deployments',
];
const REVIEW_KEYS = ['reviews', 'customerreviews', 'ratings', 'reviewitems', 'appreviews'];
const COMMENT_KEYS = ['comments', 'replies', 'reviewreplies', 'responses', 'developerresponses'];

const LABELS = {
  store: '应用商店',
  listing: '商店文案',
  release: '发布状态',
  review: '用户评论',
  comment: '评论回复',
};

const isObject = (value) =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

function messageOf(error) {
  if (typeof error === 'string') return error;
  if (error && typeof error.message === 'string') return error.message;
  return '未知错误';
}

function objectError(code, message) {
  return Object.assign(new Error(message), { code });
}

function isTextPart(part) {
  return Boolean(part) && part.type === 'text' && typeof part.text === 'string';
}

function textOf(result) {
  const content = result?.content;
  if (!Array.isArray(content)) return '';
  return content
    .filter(isTextPart)
    .map((part) => part.text)
    .join('\n')
    .trim();
}

function parseEnvelope(result) {
  const structured = result?.structuredContent;
  if (structured !== undefined && structured !== null) return structured;
  const text = textOf(result);
  if (!text) throw new Error('上游返回空响应');
  return JSON.parse(text);
}

function unwrap(result) {
  const envelope = parseEnvelope(result);
  if (!isObject(envelope)) return envelope;
  if (envelope.success === false) {
    throw new Error(envelope.message || envelope.error?.message || '上游返回失败');
  }
  if (envelope.success === true && 'data' in envelope) return envelope.data;
  return envelope;
}

async function callTool(ctx, name, args) {
  const result = await ctx.mcp.call(name, args);
  if (result && result.isError) {
    const message = textOf(result) || `上游工具 ${name} 调用失败`;
    throw new Error(message);
  }
  return result;
}

function normalizeKey(key) {
  return key.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function collectArrays(node, aliases, out, depth) {
  if (depth > 3 || !isObject(node)) return;
  for (const [key, value] of Object.entries(node)) {
    const name = normalizeKey(key);
    if (Array.isArray(value) && aliases.includes(name)) {
      if (!out[name]) out[name] = value;
    } else {
      collectArrays(value, aliases, out, depth + 1);
    }
  }
}

function pickSections(data, aliases) {
  const found = {};
  collectArrays(data, aliases, found, 0);
  return found;
}

function appendComment(out, reviewId, value) {
  if (Array.isArray(value)) {
    value.forEach((item) =>
      out.push(isObject(item) ? { reviewId, ...item } : { reviewId, text: item }),
    );
    return;
  }
  if (isObject(value)) {
    out.push({ reviewId, ...value });
    return;
  }
  if (typeof value === 'string' && value) out.push({ reviewId, text: value });
}

function commentsFromReviews(reviews) {
  const out = [];
  for (const review of reviews) {
    if (!isObject(review)) continue;
    for (const [key, value] of Object.entries(review)) {
      if (!/reply|response|comment/i.test(key)) continue;
      appendComment(out, review.id, value);
    }
  }
  return out;
}

function refFor(type, projectId) {
  return `${REF_PREFIX}${type}=${projectId}`;
}

function linksFor(projectId, types) {
  const links = {};
  for (const type of types) {
    links[type] = { ref: refFor(type, projectId), text: LABELS[type] };
  }
  return links;
}

async function resolveStore(projectId, ctx) {
  const inspection = unwrap(await callTool(ctx, 'inspect_store', { projectId }));
  if (!isObject(inspection)) {
    throw objectError('OBJECT_NOT_FOUND', '上游未返回可解析的商店信息');
  }
  return {
    type: 'store',
    data: { projectId, inspection },
    links: linksFor(projectId, ['listing', 'release', 'review', 'comment']),
  };
}

async function resolveListing(projectId, ctx) {
  const listing = unwrap(await callTool(ctx, 'get_store_listing', { projectId }));
  if (listing === undefined || listing === null) {
    throw objectError('OBJECT_NOT_FOUND', '上游未返回商店文案');
  }
  return {
    type: 'listing',
    data: { projectId, listing },
    links: linksFor(projectId, ['store']),
  };
}

async function resolveRelease(projectId, ctx) {
  const inspection = unwrap(await callTool(ctx, 'inspect_store', { projectId }));
  const sections = pickSections(inspection, RELEASE_KEYS);
  if (Object.keys(sections).length === 0) {
    throw objectError('OBJECT_NOT_FOUND', '上游未返回发布或版本信息');
  }
  return {
    type: 'release',
    data: { projectId, ...sections },
    links: linksFor(projectId, ['store']),
  };
}

async function resolveReview(projectId, ctx) {
  const inspection = unwrap(await callTool(ctx, 'inspect_store', { projectId }));
  const sections = pickSections(inspection, REVIEW_KEYS);
  if (Object.keys(sections).length === 0) {
    throw objectError('OBJECT_NOT_FOUND', '上游未返回评论信息');
  }
  return {
    type: 'review',
    data: { projectId, reviews: Object.values(sections).flat() },
    links: linksFor(projectId, ['store', 'comment']),
  };
}

async function resolveComment(projectId, ctx) {
  const inspection = unwrap(await callTool(ctx, 'inspect_store', { projectId }));
  const reviewSections = pickSections(inspection, REVIEW_KEYS);
  const commentSections = pickSections(inspection, COMMENT_KEYS);
  if (Object.keys(reviewSections).length === 0 && Object.keys(commentSections).length === 0) {
    throw objectError('OBJECT_NOT_FOUND', '上游未返回评论或回复信息');
  }
  const reviews = Object.values(reviewSections).flat();
  const topLevel = Object.values(commentSections).flat();
  const comments = [...topLevel, ...commentsFromReviews(reviews)];
  return {
    type: 'comment',
    data: { projectId, comments },
    links: linksFor(projectId, ['store', 'review']),
  };
}

const RESOLVERS = {
  store: resolveStore,
  listing: resolveListing,
  release: resolveRelease,
  review: resolveReview,
  comment: resolveComment,
};

function parseProjectId(value) {
  if (!UUID_RE.test(value)) {
    throw objectError('OBJECT_INVALID_REF', '项目地址必须是 UUID');
  }
  return value;
}

function errorCode(error) {
  const msg = messageOf(error).toLowerCase();
  if (AUTH_RE.test(msg)) return 'OBJECT_AUTH_REQUIRED';
  if (NOT_FOUND_RE.test(msg)) return 'OBJECT_NOT_FOUND';
  return undefined;
}

function normalizeError(error) {
  if (error && typeof error.code === 'string') return error;
  const code = errorCode(error);
  if (!code) return error;
  return objectError(code, messageOf(error));
}

export async function resolve(address, { signal, version }, ctx) {
  const match = /^(store|listing|release|review|comment)=(.+)$/.exec(address);
  if (!match) throw objectError('OBJECT_INVALID_REF', '未知地址');
  const projectId = parseProjectId(match[2]);
  try {
    return await RESOLVERS[match[1]](projectId, ctx);
  } catch (error) {
    throw normalizeError(error);
  }
}

function recallLimit(options) {
  const value = options && options.recallLimit;
  if (Number.isInteger(value) && value > 0) return value;
  return 20;
}

function projectList(data) {
  if (Array.isArray(data)) return data;
  if (isObject(data) && Array.isArray(data.projects)) return data.projects;
  return [];
}

function projectMatches(project, query) {
  if (!query) return true;
  if (!isObject(project)) return false;
  const fields = [project.name, project.category, project.platform];
  return fields.some(
    (value) => typeof value === 'string' && value.toLowerCase().includes(query),
  );
}

function projectToResult(project) {
  if (!isObject(project) || !UUID_RE.test(String(project.id))) return null;
  const parts = [project.name, project.category, project.platform].filter(
    (part) => typeof part === 'string' && part.trim(),
  );
  const text = parts.join(' · ').replace(/\s+/g, ' ') || project.id;
  return { ref: refFor('store', project.id), text };
}

export const engine = {
  id: 'gateway.search:applaunchflow',
  group: 'gateway.search',
  name: 'applaunchflow',
  displayName: 'AppLaunchFlow 项目',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['habit tracker', 'photo editor'],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const data = unwrap(await callTool(ctx, 'list_projects', {}));
        const projects = projectList(data);
        const q = String(query ?? '').trim().toLowerCase();
        const results = projects
          .filter((project) => projectMatches(project, q))
          .slice(0, recallLimit(options))
          .map(projectToResult)
          .filter(Boolean);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: messageOf(error) },
        };
      }
    },
  },
};
