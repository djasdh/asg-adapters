const ADAPTER_ID = 'bayselonarrend-openintegrations-3d385d78';
const ENGINE_NAME = ADAPTER_ID;

function objectError(message, code) {
  return Object.assign(new Error(message), { code });
}

function invalidRef() {
  return objectError('未知地址', 'OBJECT_INVALID_REF');
}

function decodePart(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function extractText(result) {
  if (!result || !Array.isArray(result.content)) {
    return null;
  }
  const part = result.content.find(
    (entry) => entry && entry.type === 'text' && typeof entry.text === 'string'
  );
  return part ? part.text : null;
}

function extractPayload(result) {
  if (result && result.structuredContent !== undefined) {
    return result.structuredContent;
  }
  const text = extractText(result);
  if (text === null) {
    throw new Error('上游返回为空');
  }
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

async function callTool(name, args, ctx) {
  const result = await ctx.mcp.call(name, args);
  if (result && result.isError) {
    const detail = extractText(result) || '上游工具报错';
    throw new Error(`${name} 调用失败：${detail}`);
  }
  return extractPayload(result);
}

async function resolveCatalog(ctx) {
  const payload = await callTool('list_libraries', {}, ctx);
  if (!payload || typeof payload !== 'object' || !Array.isArray(payload.libraries)) {
    throw new Error('上游库目录返回格式异常');
  }
  return {
    type: 'catalog',
    data: {
      language: payload.language ?? null,
      url: payload.url ?? null,
      libraries: payload.libraries
    }
  };
}

async function resolveLibrary(name, ctx) {
  if (!name) {
    throw invalidRef();
  }
  const payload = await callTool('list_library_methods', { library: name }, ctx);
  if (typeof payload === 'string') {
    if (/^Library not found/i.test(payload)) {
      throw objectError(`库不存在：${name}`, 'OBJECT_NOT_FOUND');
    }
    throw new Error(`上游库读取失败：${payload}`);
  }
  if (!payload || typeof payload !== 'object' || !Array.isArray(payload.methods)) {
    throw new Error('上游库返回格式异常');
  }
  return {
    type: 'library',
    data: {
      library: typeof payload.library === 'string' ? payload.library : name,
      methods: payload.methods
    }
  };
}

async function resolveMethod(library, method, ctx) {
  if (!library || !method) {
    throw invalidRef();
  }
  const payload = await callTool('get_method', { library, method }, ctx);
  if (typeof payload === 'string') {
    if (/^Method not found/i.test(payload)) {
      throw objectError(`方法不存在：${library}.${method}`, 'OBJECT_NOT_FOUND');
    }
    throw new Error(`上游方法读取失败：${payload}`);
  }
  if (!payload || typeof payload !== 'object' || typeof payload.method !== 'string') {
    throw new Error('上游方法返回格式异常');
  }
  const actualLibrary = typeof payload.library === 'string' ? payload.library : library;
  return {
    type: 'method',
    data: payload,
    links: {
      library: {
        ref: `${ADAPTER_ID}@library=${encodeURIComponent(actualLibrary)}`,
        text: actualLibrary
      }
    }
  };
}

export async function resolve(address, { signal, version }, ctx) {
  if (typeof address !== 'string') {
    throw invalidRef();
  }
  if (address === 'catalog=all') {
    return resolveCatalog(ctx);
  }
  const methodMatch = /^method=([^/]+)\/([^/]+)$/.exec(address);
  if (methodMatch) {
    return resolveMethod(decodePart(methodMatch[1]), decodePart(methodMatch[2]), ctx);
  }
  const libraryMatch = /^library=(.+)$/.exec(address);
  if (libraryMatch) {
    return resolveLibrary(decodePart(libraryMatch[1]), ctx);
  }
  throw invalidRef();
}

function toSearchResult(item) {
  if (!item || typeof item.library !== 'string' || typeof item.method !== 'string') {
    return null;
  }
  const ref = `${ADAPTER_ID}@method=${encodeURIComponent(item.library)}/${encodeURIComponent(item.method)}`;
  const pieces = [item.library, item.method, item.title, item.description]
    .filter((part) => typeof part === 'string' && part.trim() !== '');
  const text = pieces.join(' · ').replace(/\s+/g, ' ').trim();
  return { ref, text: text || `${item.library}.${item.method}` };
}

function failMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

export const engine = {
  id: `gateway.search:${ENGINE_NAME}`,
  group: 'gateway.search',
  name: ENGINE_NAME,
  displayName: 'OpenIntegrations 文档方法搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: [
        'Telegram SendMessage',
        'PostgreSQL query',
        'Google Drive upload'
      ]
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const text = typeof query === 'string' ? query.trim() : '';
        if (!text) {
          return {
            ok: false,
            latencyMs: Date.now() - started,
            error: { kind: 'api', message: '查询不能为空' }
          };
        }
        const recall = Number(options && options.recallLimit);
        const limit = Math.min(
          20,
          Math.max(1, Number.isFinite(recall) && recall > 0 ? Math.floor(recall) : 8)
        );
        const payload = await callTool('search_methods', { query: text, limit }, ctx);
        if (!Array.isArray(payload)) {
          throw new Error('上游搜索返回格式异常');
        }
        const results = payload.map(toSearchResult).filter(Boolean);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: failMessage(error) }
        };
      }
    }
  }
};
