const ADAPTER_ID = 'app-release-regression-churn-radar-i-a5a45e53';
const IOS_ID = /^\d{1,15}$/;
const ANDROID_ID = /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/;
const ADDRESS = /^(store|release|review)=(ios|android):([^:\s]+)$/;

function objectError(code, message) {
  return Object.assign(new Error(message), { code });
}

function invalidRef() {
  return objectError('OBJECT_INVALID_REF', '地址格式应为 store|release|review=(ios:<数字ID>|android:<包名>)');
}

function parseTarget(address) {
  const match = ADDRESS.exec(String(address ?? ''));
  if (!match) throw invalidRef();
  const [, type, platform, id] = match;
  const valid = platform === 'ios' ? IOS_ID.test(id) : ANDROID_ID.test(id);
  if (!valid) throw invalidRef();
  return { type, platform, id };
}

function makeRef(type, target) {
  return `${ADAPTER_ID}@${type}=${target.platform}:${target.id}`;
}

function appArgument(target) {
  return target.platform === 'ios'
    ? { iosAppId: target.id }
    : { googlePlayId: target.id };
}

function classifyToolError(message) {
  if (/auth|unauthori[sz]ed|forbidden|token|login|401|403/i.test(message)) {
    return 'OBJECT_AUTH_REQUIRED';
  }
  if (/not[_ ]?found|no such app|app_not_found|404/i.test(message)) {
    return 'OBJECT_NOT_FOUND';
  }
  return 'UPSTREAM_ERROR';
}

function resultText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  const textPart = content.find((part) => part && part.type === 'text' && typeof part.text === 'string');
  return textPart?.text ?? '';
}

function parseToolResult(result) {
  if (result?.isError) {
    const message = resultText(result) || '上游工具返回错误';
    throw objectError(classifyToolError(message), message);
  }
  let data = result?.structuredContent;
  if (data == null) {
    const text = resultText(result);
    if (!text) throw objectError('UPSTREAM_ERROR', '上游未返回可解析的数据');
    try {
      data = JSON.parse(text);
    } catch {
      throw objectError('UPSTREAM_ERROR', '上游返回内容不是有效 JSON');
    }
  }
  if (data === null || typeof data !== 'object') {
    throw objectError('UPSTREAM_ERROR', '上游返回的数据不是对象');
  }
  return data;
}

async function callTool(ctx, source, args) {
  const result = await ctx.mcp.call(source, args);
  return parseToolResult(result);
}

function linksFor(target) {
  const links = {};
  if (target.type !== 'store') {
    links.store = { ref: makeRef('store', target), text: '应用商店元数据' };
  }
  if (target.type !== 'review') {
    links.review = { ref: makeRef('review', target), text: '应用评论样本' };
  }
  if (target.type !== 'release') {
    links.release = { ref: makeRef('release', target), text: '版本回归与流失雷达' };
  }
  return links;
}

function extractionArgs(target, includeRadar) {
  return {
    apps: [appArgument(target)],
    countries: ['us'],
    maxReviewsPerApp: includeRadar ? 200 : 50,
    includeChurnRadar: includeRadar,
    minSamplePerVersion: 30
  };
}

async function loadStore(target, ctx) {
  return callTool(ctx, 'app_release_churn_radar_metadata', {
    app: appArgument(target),
    countries: ['us']
  });
}

async function loadRelease(target, ctx) {
  return callTool(ctx, 'app_release_churn_radar_extract', extractionArgs(target, true));
}

async function loadReview(target, ctx) {
  return callTool(ctx, 'app_release_churn_radar_extract', extractionArgs(target, false));
}

export async function resolve(address, { signal, version }, ctx) {
  const target = parseTarget(address);
  let data;
  if (target.type === 'store') {
    data = await loadStore(target, ctx);
  } else if (target.type === 'release') {
    data = await loadRelease(target, ctx);
  } else {
    data = await loadReview(target, ctx);
  }
  return { type: target.type, data, links: linksFor(target) };
}
