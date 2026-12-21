const CHARGE_CAP_USD = 0.1;

const TOOL = {
  email: 'jackalalpha--email-verifier-lite',
  pdf: 'jackalalpha--docs-to-markdown',
  post: 'jackalalpha--career-site-jobs-scraper',
};

const FIELDS = {
  email: ['email', 'normalizedEmail', 'address', 'emailAddress', 'input', 'value'],
  pdf: ['url', 'sourceUrl', 'documentUrl', 'inputUrl', 'originalUrl'],
  post: ['url', 'jobUrl', 'postingUrl', 'applyUrl', 'link', 'sourceUrl'],
};

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function decodePart(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    throw fail('OBJECT_INVALID_REF', '对象地址中的编码无效');
  }
}

function validateValue(type, value) {
  if (type === 'email') {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
      throw fail('OBJECT_INVALID_REF', '邮箱地址格式无效');
    }
    return;
  }

  let url;
  try {
    url = new URL(value);
  } catch {
    throw fail('OBJECT_INVALID_REF', '文档或职位地址不是有效 URL');
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw fail('OBJECT_INVALID_REF', '仅支持 http 或 https 地址');
  }
}

function contentText(parts) {
  if (!Array.isArray(parts)) return '';
  return parts
    .map((part) => (typeof part?.text === 'string' ? part.text : ''))
    .filter(Boolean)
    .join('\n')
    .trim();
}

function textOf(result) {
  return contentText(result?.content);
}

function authNeeded(message) {
  return /(401|403|unauthori[sz]ed|forbidden|api token|access token|credential)/i.test(message);
}

function failureFromResult(result) {
  const message = textOf(result) || '上游未返回错误详情';
  const auth = authNeeded(message);
  return fail(
    auth ? 'OBJECT_AUTH_REQUIRED' : 'UPSTREAM_ERROR',
    auth ? '上游需要有效的 Apify 凭据' : `上游读取失败：${message.slice(0, 240)}`,
  );
}

async function callTool(ctx, tool, input, signal) {
  let result;
  try {
    result = await ctx.mcp.call(tool, input, { signal });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const auth = authNeeded(message);
    throw fail(
      auth ? 'OBJECT_AUTH_REQUIRED' : 'UPSTREAM_ERROR',
      auth ? '上游需要有效的 Apify 凭据' : `上游调用失败：${message.slice(0, 240)}`,
    );
  }

  if (!result || result.isError) throw failureFromResult(result);
  return result;
}

function parseJsonText(text) {
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  const body = (fence ? fence[1] : text).trim();

  try {
    return JSON.parse(body);
  } catch {
    // 尝试从说明文字中截取 JSON 主体。
  }

  const start = body.search(/[\[{]/);
  const end = Math.max(body.lastIndexOf(']'), body.lastIndexOf('}'));
  if (start >= 0 && end > start) {
    try {
      return JSON.parse(body.slice(start, end + 1));
    } catch {
      // 落到统一错误。
    }
  }

  throw fail('UPSTREAM_ERROR', '无法解析上游返回的 JSON 数据');
}

function itemsFrom(value) {
  if (Array.isArray(value)) return value;
  if (!value || typeof value !== 'object') {
    throw fail('UPSTREAM_ERROR', '上游返回的数据不是对象或数组');
  }

  for (const key of ['items', 'datasetItems', 'results', 'data']) {
    if (Array.isArray(value[key])) return value[key];
  }

  if (value.structuredContent && typeof value.structuredContent === 'object') {
    return itemsFrom(value.structuredContent);
  }

  if (value.runId || value.datasetId || value.defaultDatasetId) return null;
  return [value];
}

function extractItems(result) {
  if (result.structuredContent !== undefined && result.structuredContent !== null) {
    const items = itemsFrom(result.structuredContent);
    if (items) return items;
  }

  const text = textOf(result);
  if (!text) throw fail('UPSTREAM_ERROR', '上游未返回数据集条目');

  const items = itemsFrom(parseJsonText(text));
  if (!items) throw fail('UPSTREAM_ERROR', '上游文本未包含数据集条目');
  return items;
}

function normalize(value) {
  return String(value).trim().replace(/\/+$/, '').toLowerCase();
}

function pickOne(items, wanted, fields, allowFirstIfMany) {
  const records = items.filter((item) => item && typeof item === 'object' && !Array.isArray(item));
  if (records.length === 0) throw fail('OBJECT_NOT_FOUND', '上游未返回匹配记录');

  const target = normalize(wanted);
  const hit = records.find((item) =>
    fields.some((field) => typeof item[field] === 'string' && normalize(item[field]) === target),
  );

  if (hit) return hit;
  if (records.length === 1 || allowFirstIfMany) return records[0];
  throw fail('OBJECT_NOT_FOUND', '上游返回多条记录，无法定位目标对象');
}

function inputFor(type, value) {
  if (type === 'email') {
    return {
      emails: [value],
      maxTotalChargeUsd: CHARGE_CAP_USD,
    };
  }

  return {
    startUrls: [{ url: value }],
    maxTotalChargeUsd: CHARGE_CAP_USD,
  };
}

export async function resolve(address, options = {}, ctx) {
  const match = /^(email|pdf|post)=(.+)$/.exec(String(address ?? ''));
  if (!match) throw fail('OBJECT_INVALID_REF', '无法识别的对象地址');

  const type = match[1];
  const value = decodePart(match[2]);
  validateValue(type, value);

  const result = await callTool(ctx, TOOL[type], inputFor(type, value), options?.signal);
  const items = extractItems(result);
  const data = pickOne(items, value, FIELDS[type], type === 'post');

  return { type, data };
}
