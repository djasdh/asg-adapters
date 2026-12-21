const ADAPTER = 'picsha-ai-1ab3b17c';
const COLLECTION_PAGE_SIZE = 20;
const DOC_MIME_PREFIXES = [
  'application/pdf',
  'application/msword',
  'application/vnd.ms-',
  'application/vnd.openxmlformats-officedocument.',
  'application/vnd.oasis.opendocument.',
  'application/rtf',
  'application/json',
  'application/xml',
];

function coded(message, code) {
  return Object.assign(new Error(message), { code });
}

function clean(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function firstText(result) {
  const blocks = Array.isArray(result?.content) ? result.content : [];
  const block = blocks.find((item) => item?.type === 'text' && typeof item.text === 'string');
  return block?.text;
}

function parseResult(result) {
  if (result?.isError) throw new Error(firstText(result) || '上游工具返回错误');
  if (result?.structuredContent != null) return result.structuredContent;
  const text = firstText(result);
  if (typeof text !== 'string' || !text.trim()) throw new Error('上游响应缺少 JSON 文本');
  return JSON.parse(text);
}

function parseAssetBlocks(result) {
  if (result?.isError) throw new Error(firstText(result) || '上游搜索失败');
  const blocks = Array.isArray(result?.content) ? result.content : [];
  const assets = [];
  for (const block of blocks) {
    if (block?.type !== 'text' || typeof block.text !== 'string') continue;
    try {
      const value = JSON.parse(block.text);
      if (value && typeof value === 'object') assets.push(value);
    } catch {
      // 搜索工具除资产 JSON 外不保证没有其他文本块，忽略不可解析的文本。
    }
  }
  return assets;
}

function assetType(asset) {
  const mime = clean(asset?.mimeType).toLowerCase();
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('text/')) return 'document';
  return DOC_MIME_PREFIXES.some((prefix) => mime === prefix || mime.startsWith(prefix)) ? 'document' : null;
}

function assetRef(type, id) {
  return `${ADAPTER}@${type}=${encodeURIComponent(String(id))}`;
}

function collectionRef(id, page = 1) {
  const base = `${ADAPTER}@collection=${encodeURIComponent(String(id))}`;
  return page > 1 ? `${base}&page=${page}` : base;
}

function assetText(type, asset) {
  const tags = Array.isArray(asset?.tags) ? asset.tags.slice(0, 8).map(clean).join(',') : '';
  const name = clean(asset?.originalName ?? asset?.name ?? asset?.title ?? asset?.id ?? '未命名');
  const parts = [`[${type}]`, name, clean(asset?.mimeType), clean(asset?.status), clean(asset?.createdAt), tags];
  return parts.filter(Boolean).join(' | ').slice(0, 1000);
}

function assetCandidate(asset) {
  if (!asset || asset.id == null) return null;
  const type = assetType(asset);
  if (!type) return null;
  return { ref: assetRef(type, asset.id), text: assetText(type, asset) };
}

function groupCandidate(group) {
  if (!group || group.id == null) return null;
  const kind = clean(group.kind);
  const parts = ['[collection]', clean(group.name ?? group.id), kind ? `类型=${kind}` : ''];
  return {
    ref: collectionRef(group.id),
    text: parts.filter(Boolean).join(' | ').slice(0, 1000),
  };
}

function positiveInt(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.floor(number) : fallback;
}

function collectCandidates(assets, limit) {
  const out = [];
  for (const asset of assets) {
    if (out.length >= limit) break;
    const candidate = assetCandidate(asset);
    if (candidate) out.push(candidate);
  }
  return out;
}

async function searchGroups(query, limit, ctx) {
  const raw = parseResult(await ctx.mcp.call('picsha_list_dam_groups', {
    kind: 'all',
    search: query,
    limit: Math.min(Math.max(limit, 1), 200),
    page: 1,
  }));
  return Array.isArray(raw?.results) ? raw.results : [];
}

async function appendGroups(out, query, limit, ctx) {
  const remaining = limit - out.length;
  if (remaining <= 0) return out;
  try {
    const groups = await searchGroups(query, remaining, ctx);
    const candidates = groups.map(groupCandidate).filter(Boolean).slice(0, remaining);
    return out.concat(candidates);
  } catch (error) {
    if (out.length === 0) throw error;
    return out;
  }
}

async function searchCandidates(query, limit, ctx) {
  const result = await ctx.mcp.call('picsha_search_assets', {
    query,
    mode: 'ai',
    sort: 'relevance',
  });
  const out = collectCandidates(parseAssetBlocks(result), limit);
  return appendGroups(out, query, limit, ctx);
}

export const engine = {
  id: 'gateway.search:picsha-ai-1ab3b17c',
  group: 'gateway.search',
  name: 'picsha-ai-1ab3b17c',
  displayName: 'Picsha AI 媒体库',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: ['日落 海报', 'product launch video', '年度报告 PDF'],
  }],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const text = String(query ?? '').trim();
        if (!text) throw new Error('查询不能为空');
        if (options?.signal?.aborted) throw new Error('搜索已取消');
        const limit = positiveInt(options?.recallLimit, 5);
        const results = await searchCandidates(text, limit, ctx);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: String(error?.message || error) },
        };
      }
    },
  },
};

function decodeSegment(segment) {
  try {
    return decodeURIComponent(segment);
  } catch {
    throw coded('地址编码无效', 'OBJECT_INVALID_REF');
  }
}

function toObjectError(error) {
  if (error?.code && String(error.code).startsWith('OBJECT_')) return error;
  const message = String(error?.message || error);
  if (/\((401|403)\)|unauthorized|forbidden/i.test(message)) {
    return coded(`需要有效的 Picsha API Key：${message}`, 'OBJECT_AUTH_REQUIRED');
  }
  if (/\(404\)|not found/i.test(message)) {
    return coded(`对象不存在：${message}`, 'OBJECT_NOT_FOUND');
  }
  return coded(`读取对象失败：${message}`, 'OBJECT_UPSTREAM_ERROR');
}

async function resolveAsset(type, id, ctx) {
  if (!id) throw coded('缺少资产 ID', 'OBJECT_INVALID_REF');
  try {
    const data = parseResult(await ctx.mcp.call('picsha_get_asset', { id }));
    if (!data || typeof data !== 'object' || data.id == null) {
      throw coded('上游未返回资产对象', 'OBJECT_NOT_FOUND');
    }
    if (assetType(data) !== type) {
      throw coded(`资产类型不是 ${type}`, 'OBJECT_NOT_FOUND');
    }
    return { type, data };
  } catch (error) {
    throw toObjectError(error);
  }
}

function collectionLinks(id, page, count, pagination) {
  const links = {};
  const total = Number(pagination.total);
  const limit = Number(pagination.limit) || COLLECTION_PAGE_SIZE;
  const hasNext = Number.isFinite(total) ? page * limit < total : count >= limit;
  if (hasNext) links.next = { ref: collectionRef(id, page + 1), text: '下一页' };
  if (page > 1) links.prev = { ref: collectionRef(id, page - 1), text: '上一页' };
  return Object.keys(links).length ? links : null;
}

async function resolveCollection(id, page, ctx) {
  if (!id) throw coded('缺少集合 ID', 'OBJECT_INVALID_REF');
  try {
    const raw = parseResult(await ctx.mcp.call('picsha_get_dam_group', {
      id,
      limit: COLLECTION_PAGE_SIZE,
      page,
    }));
    const collection = raw?.collection;
    const listed = raw?.assets;
    if (!collection || collection.id == null || !Array.isArray(listed?.results)) {
      throw coded('上游未返回集合对象', 'OBJECT_NOT_FOUND');
    }
    const items = listed.results.map(assetCandidate).filter(Boolean);
    const pagination = listed.pagination && typeof listed.pagination === 'object' ? listed.pagination : {};
    const data = { ...collection, items, pagination };
    const links = collectionLinks(collection.id, page, listed.results.length, pagination);
    return links ? { type: 'collection', data, links } : { type: 'collection', data };
  } catch (error) {
    throw toObjectError(error);
  }
}

export async function resolve(address, { signal, version }, ctx) {
  const value = String(address ?? '');
  const assetMatch = /^(image|video|document)=([^&]+)$/.exec(value);
  if (assetMatch) return resolveAsset(assetMatch[1], decodeSegment(assetMatch[2]), ctx);
  const collectionMatch = /^collection=([^&]+)(?:&page=([1-9]\d*))?$/.exec(value);
  if (collectionMatch) {
    return resolveCollection(decodeSegment(collectionMatch[1]), Number(collectionMatch[2] || 1), ctx);
  }
  throw coded('未知地址', 'OBJECT_INVALID_REF');
}
