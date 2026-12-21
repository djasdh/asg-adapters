const ADAPTER = 'shotlingo-4d562fb0';

const SOURCES = {
  template: {
    tool: 'list_templates',
    type: 'screenshot',
    label: '模板',
    keys: ['templates', 'items', 'results', 'data'],
    idFields: ['id', 'templateId', 'slug', 'name']
  },
  project: {
    tool: 'list_projects',
    type: 'screenshot',
    label: '项目',
    keys: ['projects', 'items', 'results', 'data'],
    idFields: ['id', 'projectId', 'slug', 'name']
  },
  apple: {
    tool: 'list_app_store_apps',
    type: 'store',
    label: 'App Store',
    keys: ['apps', 'applications', 'items', 'results', 'data'],
    idFields: ['id', 'appId', 'appleId', 'bundleId', 'name']
  },
  google: {
    tool: 'list_google_play_apps',
    type: 'store',
    label: 'Google Play',
    keys: ['apps', 'applications', 'items', 'results', 'data'],
    idFields: ['id', 'appId', 'packageName', 'bundleId', 'name']
  }
};

const TYPE_KINDS = {
  screenshot: ['template', 'project'],
  store: ['apple', 'google']
};

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function upstreamError(message) {
  return Object.assign(new Error(message || '上游读取失败'), { code: 'UPSTREAM' });
}

function singleLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function responseText(response) {
  if (!Array.isArray(response?.content)) return '';
  return response.content
    .filter((part) => part && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
}

function readPayload(response) {
  if (response?.isError) {
    throw upstreamError(responseText(response) || '上游返回错误');
  }
  if (response && response.structuredContent != null) {
    return response.structuredContent;
  }
  const text = responseText(response);
  if (!text) throw upstreamError('上游返回空响应');
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

async function callTool(ctx, tool, signal) {
  let response;
  try {
    response = signal
      ? await ctx.mcp.call(tool, {}, { signal })
      : await ctx.mcp.call(tool, {});
  } catch (error) {
    throw upstreamError(error?.message || String(error));
  }
  return readPayload(response);
}

function arrayFrom(data, keys) {
  if (Array.isArray(data)) return data;
  if (!data || typeof data !== 'object') return null;
  for (const key of keys) {
    if (Array.isArray(data[key])) return data[key];
  }
  for (const wrapper of ['items', 'results', 'data', 'apps', 'templates', 'projects']) {
    const nested = data[wrapper];
    if (!nested || typeof nested !== 'object' || Array.isArray(nested)) continue;
    for (const key of keys) {
      if (Array.isArray(nested[key])) return nested[key];
    }
  }
  return null;
}

function idOf(kind, item) {
  if (!item || typeof item !== 'object') return null;
  for (const field of SOURCES[kind].idFields) {
    const value = item[field];
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return null;
}

function firstText(item, fields) {
  for (const field of fields) {
    const value = item?.[field];
    if (typeof value === 'string' && value.trim()) return singleLine(value);
  }
  return '';
}

async function loadList(ctx, kind, signal) {
  const source = SOURCES[kind];
  const payload = await callTool(ctx, source.tool, signal);
  const items = arrayFrom(payload, source.keys);
  if (!items) throw upstreamError(`无法解析 ${source.tool} 的列表响应`);
  return items;
}

function parseAddress(address) {
  const match = /^(screenshot|store)=([a-z]+):(.+)$/.exec(String(address || ''));
  if (!match || !TYPE_KINDS[match[1]].includes(match[2])) {
    throw fail('OBJECT_INVALID_REF', '未知地址，应形如 shotlingo-4d562fb0@store=apple:123');
  }
  let id;
  try {
    id = decodeURIComponent(match[3]);
  } catch {
    throw fail('OBJECT_INVALID_REF', '地址中的标识编码无效');
  }
  if (!id) throw fail('OBJECT_INVALID_REF', '地址缺少对象标识');
  return { type: match[1], kind: match[2], id };
}

function findExact(kind, items, id) {
  const hit = items.find((item) => idOf(kind, item) === id);
  if (!hit) throw fail('OBJECT_NOT_FOUND', `未找到 ${kind}:${id}`);
  return hit;
}

function isAuthMessage(message) {
  return /auth|sign.?in|oauth|unauthori[sz]ed|forbidden|credential|api key|\b401\b|\b403\b/i.test(message);
}

function normalizeResolveError(error) {
  if (typeof error?.code === 'string' && error.code.startsWith('OBJECT_')) return error;
  const message = error?.message || String(error);
  if (isAuthMessage(message)) {
    return fail('OBJECT_AUTH_REQUIRED', `需要 ShotLingo 登录、付费计划或商店授权: ${message}`);
  }
  return fail('OBJECT_READ_FAILED', `读取失败: ${message}`);
}

export async function resolve(address, options, ctx) {
  try {
    const { type, kind, id } = parseAddress(address);
    const items = await loadList(ctx, kind, options?.signal);
    const item = findExact(kind, items, id);
    return { type, data: { ...item, kind, id } };
  } catch (error) {
    throw normalizeResolveError(error);
  }
}

function candidateText(kind, item, id) {
  const source = SOURCES[kind];
  const name = firstText(item, ['name', 'title', 'displayName', 'bundleName', 'slug']) || id;
  const description = firstText(item, ['description', 'subtitle', 'summary', 'shortDescription']);
  const suffix = description ? ` - ${description.slice(0, 160)}` : '';
  return singleLine(`${source.label} ${name} (${id})${suffix}`);
}

async function collectLists(ctx, signal) {
  const kinds = Object.keys(SOURCES);
  const settled = await Promise.allSettled(
    kinds.map((kind) => loadList(ctx, kind, signal))
  );
  const lists = [];
  let firstError = null;
  settled.forEach((result, index) => {
    if (result.status === 'fulfilled') lists.push([kinds[index], result.value]);
    else if (!firstError) firstError = result.reason;
  });
  if (!lists.length) throw firstError || new Error('没有可用的上游列表');
  return lists;
}

async function runSearch(query, options, ctx) {
  const needle = singleLine(query).toLowerCase();
  if (!needle) return [];
  const lists = await collectLists(ctx, options?.signal);
  const requested = Number(options?.recallLimit);
  const limit = Number.isFinite(requested) ? Math.max(1, Math.min(requested, 50)) : 20;
  const results = [];
  for (const [kind, items] of lists) {
    for (const item of items) {
      const id = idOf(kind, item);
      if (!id) continue;
      if (!JSON.stringify(item).toLowerCase().includes(needle)) continue;
      const type = SOURCES[kind].type;
      results.push({
        ref: `${ADAPTER}@${type}=${kind}:${encodeURIComponent(id)}`,
        text: candidateText(kind, item, id)
      });
      if (results.length >= limit) return results;
    }
  }
  return results;
}

export const engine = {
  id: 'gateway.search:shotlingo',
  group: 'gateway.search',
  name: 'shotlingo',
  displayName: 'ShotLingo 截图与商店',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['habit tracker', 'Breaker', 'com.example']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const results = await runSearch(query, options, ctx);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: error?.message || String(error) }
        };
      }
    }
  }
};
