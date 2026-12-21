const NOT_FOUND_PATTERN = /(not found|unknown|no such|not declared|no declaration|見つかりません|未找到|不存在)/i;

function textOf(result) {
  const content = result && result.content;
  if (!Array.isArray(content)) return '';
  return content
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n');
}

function asObject(value) {
  if (Array.isArray(value)) return { items: value };
  if (value && typeof value === 'object') return value;
  return null;
}

function tryJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function upstreamError(result, notFound) {
  const message = textOf(result).trim() || 'Ortho Earth 上游工具返回错误';
  const missing = Boolean(notFound) && NOT_FOUND_PATTERN.test(message);
  return Object.assign(new Error(message), {
    code: missing ? 'OBJECT_NOT_FOUND' : 'UPSTREAM_ERROR'
  });
}

function payload(result, notFound = false) {
  if (!result || typeof result !== 'object') {
    throw Object.assign(new Error('Ortho Earth 上游未返回结果'), { code: 'UPSTREAM_ERROR' });
  }
  if (result.isError) throw upstreamError(result, notFound);

  const structured = asObject(result.structuredContent);
  if (structured) return structured;

  const text = textOf(result).trim();
  if (!text) {
    throw Object.assign(new Error('Ortho Earth 上游返回了空结果'), { code: 'UPSTREAM_ERROR' });
  }

  return asObject(tryJson(text)) || { content: text };
}

async function callTool(tool, args, ctx, notFound = false) {
  const result = await ctx.mcp.call(tool, args);
  return payload(result, notFound);
}

export async function resolve(address, _options, ctx) {
  if (address === 'facts=current') {
    return { type: 'facts', data: await callTool('get_facts', {}, ctx) };
  }

  const setup = /^setup=(vite|html)$/.exec(address);
  if (setup) {
    const route = setup[1];
    const data = await callTool('get_started', { route }, ctx, true);
    return { type: 'setup', data: { ...data, route } };
  }

  const api = /^api=([A-Za-z_$][A-Za-z0-9_$]*)$/.exec(address);
  if (api) {
    const name = api[1];
    const data = await callTool('lookup_api', { name }, ctx, true);
    return { type: 'api', data: { ...data, name } };
  }

  if (address === 'apps=all') {
    return { type: 'apps', data: await callTool('list_apps', {}, ctx) };
  }

  throw Object.assign(new Error(`未知的 Ortho Earth 地址：${address}`), {
    code: 'OBJECT_INVALID_REF'
  });
}
