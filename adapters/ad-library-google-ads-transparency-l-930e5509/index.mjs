const TOOL = 'gleanery_actors/ad-library-scraper';
const MAX_ADS = 50;
const AUTH_PATTERN = /unauthori[sz]ed|forbidden|authentication|oauth|credential|invalid.{0,20}token|missing.{0,20}token|\b401\b|\b403\b/i;

function codedError(code, message) {
  return Object.assign(new Error(message), { code });
}

function invalidRef(message) {
  return codedError('OBJECT_INVALID_REF', message);
}

function formatError() {
  return codedError('OBJECT_UPSTREAM_ERROR', '上游返回格式无法识别');
}

function parseCompanyRef(address) {
  const match = /^company=(.+)$/.exec(address);
  if (!match) throw invalidRef('地址应为 company=<公司名称或域名>');

  let identifier;
  try {
    identifier = decodeURIComponent(match[1]);
  } catch {
    throw invalidRef('公司标识不是有效的 URL 编码');
  }

  identifier = identifier.trim();
  if (!identifier || identifier.length > 200 || /[\u0000-\u001f\u007f]/.test(identifier)) {
    throw invalidRef('公司名称或域名无效');
  }
  return identifier;
}

function buildInput(identifier) {
  return {
    advertisers: [identifier],
    includeDetails: true,
    omitEmptyFields: true,
    adTextMaxLength: 300,
    maxAdsPerAdvertiser: MAX_ADS,
    maxItems: MAX_ADS
  };
}

function textOf(block) {
  if (!block || block.type !== 'text' || typeof block.text !== 'string') return '';
  return block.text.trim();
}

function parseJsonBlocks(content) {
  if (!Array.isArray(content)) return undefined;
  for (const block of content) {
    const text = textOf(block);
    if (!text) continue;
    try {
      return JSON.parse(text);
    } catch {
      // 继续检查下一个文本块，真实载荷前可能带有说明文字。
    }
  }
  return undefined;
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isAdRecord(item) {
  return isObject(item) && typeof item.platform === 'string' && typeof item.advertiserName === 'string';
}

function pickItems(payload) {
  if (Array.isArray(payload)) return payload;
  if (isObject(payload) && Array.isArray(payload.items)) return payload.items;
  throw formatError();
}

function extractAds(result) {
  let payload = result?.structuredContent;
  if (payload == null) payload = parseJsonBlocks(result?.content);

  const items = pickItems(payload);
  if (!items.every(isAdRecord)) throw formatError();
  return items;
}

function contentText(result) {
  if (!result || !Array.isArray(result.content)) return '';
  return result.content.map(textOf).filter(Boolean).join(' ');
}

function toolFailure(result) {
  const detail = contentText(result) ||
    (result?.structuredContent ? JSON.stringify(result.structuredContent) : '');

  if (AUTH_PATTERN.test(detail)) {
    return codedError('OBJECT_AUTH_REQUIRED', '上游要求有效的 Apify 凭据，请检查 APIFY_TOKEN');
  }
  return codedError('OBJECT_UPSTREAM_ERROR', '上游工具执行失败，请检查 Apify 凭据、配额与输入');
}

function callFailure(error) {
  const message = String(error?.message ?? error);
  if (AUTH_PATTERN.test(message)) {
    return codedError('OBJECT_AUTH_REQUIRED', '上游要求有效的 Apify 凭据，请检查 APIFY_TOKEN');
  }
  return codedError('OBJECT_UPSTREAM_ERROR', '无法调用上游广告库，请检查网络、网关与 APIFY_TOKEN');
}

function summarize(identifier, ads) {
  const names = new Set();
  for (const ad of ads) names.add(ad.advertiserName);

  return {
    identifier,
    advertiserNames: Array.from(names).sort(),
    adCount: ads.length,
    ads
  };
}

export async function resolve(address, _options, ctx) {
  const identifier = parseCompanyRef(address);

  let result;
  try {
    result = await ctx.mcp.call(TOOL, buildInput(identifier));
  } catch (error) {
    throw callFailure(error);
  }

  if (result?.isError) throw toolFailure(result);

  const ads = extractAds(result);
  if (ads.length === 0) {
    throw codedError('OBJECT_NOT_FOUND', `未在 Google 或 LinkedIn 广告库中找到“${identifier}”的广告`);
  }

  return { type: 'company', data: summarize(identifier, ads) };
}
