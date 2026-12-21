const REF_PREFIX = 'api=';
const PATH_PATTERN = /^\/v1\/[a-z0-9][a-z0-9/-]*$/i;

function fail(message, code) {
  return Object.assign(new Error(message), { code });
}

function parseAddress(address) {
  if (typeof address !== 'string' || !address.startsWith(REF_PREFIX)) {
    throw fail('未知地址，应为 api=/v1/... 形式', 'OBJECT_INVALID_REF');
  }
  const target = address.slice(REF_PREFIX.length);
  if (!PATH_PATTERN.test(target)) {
    throw fail('API 地址必须是 /v1/ 下的端点路径', 'OBJECT_INVALID_REF');
  }
  return target;
}

function normalizePath(value) {
  let path = value.trim().replace(/^[A-Z]+\s+/, '');
  if (/^https?:\/\//i.test(path)) {
    try {
      path = new URL(path).pathname;
    } catch {
      return '';
    }
  }
  path = path.split('?')[0].split('#')[0];
  if (!path.startsWith('/')) path = `/${path}`;
  return path.length > 1 ? path.replace(/\/+$/, '') : path;
}

function matchesTarget(entry, target) {
  for (const key of ['path', 'endpoint', 'route']) {
    if (typeof entry[key] === 'string' && normalizePath(entry[key]) === target) {
      return true;
    }
  }
  return false;
}

function findApiEntry(root, target) {
  const stack = [root];
  while (stack.length > 0) {
    const current = stack.pop();
    if (!current || typeof current !== 'object') continue;
    if (Array.isArray(current)) {
      for (const item of current) stack.push(item);
      continue;
    }
    for (const [key, value] of Object.entries(current)) {
      const isObject = value !== null && typeof value === 'object';
      if (isObject && !Array.isArray(value) && normalizePath(key) === target) {
        return value;
      }
      if (isObject) {
        if (!Array.isArray(value) && matchesTarget(value, target)) return value;
        stack.push(value);
      }
    }
  }
  return null;
}

function readJson(result) {
  if (result?.isError) {
    throw fail('ExactJSON 目录读取失败', 'UPSTREAM_ERROR');
  }
  const structured = result?.structuredContent;
  if (structured && typeof structured === 'object' && Object.keys(structured).length > 0) {
    return structured;
  }
  const textBlock = result?.content?.find?.((item) => item?.type === 'text');
  const text = textBlock?.text ?? result?.content?.[0]?.text;
  if (typeof text !== 'string') {
    throw fail('ExactJSON 目录响应为空', 'UPSTREAM_ERROR');
  }
  try {
    return JSON.parse(text);
  } catch {
    throw fail('ExactJSON 目录响应不是有效 JSON', 'UPSTREAM_ERROR');
  }
}

export async function resolve(address, _context, ctx) {
  const target = parseAddress(address);
  const result = await ctx.mcp.call('exactjson_catalog', {});
  const catalog = readJson(result);
  const entry = findApiEntry(catalog, target);
  if (!entry) {
    throw fail(`ExactJSON 目录中未找到 API 端点 ${target}`, 'OBJECT_NOT_FOUND');
  }
  return { type: 'api', data: entry };
}
