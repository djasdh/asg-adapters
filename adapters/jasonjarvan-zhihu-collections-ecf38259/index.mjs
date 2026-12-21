const ADAPTER_ID = 'jasonjarvan-zhihu-collections-ecf38259';
const ENGINE_NAME = 'jasonjarvan-zhihu-collections-ecf38259';

function tagged(message, code) {
  return Object.assign(new Error(message), { code });
}

function collectionUrl(id) {
  return `https://www.zhihu.com/collection/${id}`;
}

function refOf(id) {
  return `${ADAPTER_ID}@collection=${id}`;
}

function firstLine(text) {
  const line = String(text ?? '').split(/\r?\n/).find((item) => item.trim());
  const summary = line ? line.trim() : '上游调用失败';
  return summary.slice(0, 300);
}

function resultText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  return content
    .filter((block) => block?.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('\n');
}

async function callTool(ctx, tool, args) {
  const result = await ctx.mcp.call(tool, args);
  const text = resultText(result);
  if (result?.isError) {
    throw tagged(firstLine(text) || `上游工具 ${tool} 调用失败`, 'OBJECT_UPSTREAM_ERROR');
  }
  if (!text) {
    throw tagged(`上游工具 ${tool} 未返回文本内容`, 'OBJECT_UPSTREAM_ERROR');
  }
  return text;
}

function parsePreviewTitles(text) {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((line) => line.includes('文章标题'));
  if (start === -1) return [];
  const titles = [];
  for (let i = start + 1; i < lines.length; i += 1) {
    const match = /^\s+\d+\.\s+(.*\S)\s*$/.exec(lines[i]);
    if (match) titles.push(match[1]);
  }
  return titles;
}

function parseCollectionInfo(text, expectedId) {
  if (/^\s*(?:获取收藏夹信息失败|错误)[:：]/m.test(text)) {
    throw tagged(firstLine(text), 'OBJECT_UPSTREAM_ERROR');
  }
  const idMatch = /收藏夹ID[:：]\s*(\d+)/.exec(text);
  const countMatch = /文章数量[:：]\s*(\d+)/.exec(text);
  if (!idMatch || !countMatch) {
    throw tagged('上游收藏夹信息格式无法解析', 'OBJECT_UPSTREAM_ERROR');
  }
  if (idMatch[1] !== expectedId) {
    throw tagged('上游返回了与请求不一致的收藏夹 ID', 'OBJECT_UPSTREAM_ERROR');
  }
  const previewTitles = parsePreviewTitles(text);
  if (text.includes('文章标题') && previewTitles.length === 0) {
    throw tagged('上游收藏夹标题预览格式无法解析', 'OBJECT_UPSTREAM_ERROR');
  }
  const articleCount = Number(countMatch[1]);
  return {
    id: idMatch[1],
    url: collectionUrl(idMatch[1]),
    articleCount,
    previewTitles,
    previewTruncated: articleCount > previewTitles.length,
  };
}

function collectionId(url) {
  const match = /\/collection\/(\d+)(?:[/?#]|$)/.exec(url);
  return match ? match[1] : null;
}

function cleanInline(text) {
  return String(text ?? '').replace(/\s+/g, ' ').trim();
}

function toCandidate(match) {
  const id = collectionId(match[2]);
  if (!id) return null;
  const name = cleanInline(match[1]) || `收藏夹 ${id}`;
  return {
    ref: refOf(id),
    text: `知乎收藏夹：${name}（ID: ${id}）`,
  };
}

function parseSearch(text) {
  if (/^\s*错误[:：]/m.test(text)) {
    throw tagged(firstLine(text), 'OBJECT_UPSTREAM_ERROR');
  }
  if (text.includes('没有找到包含') || text.includes('未找到配置的收藏夹')) {
    return [];
  }
  const entryPattern = /(?:^|\n)\d+\.\s+\*\*([\s\S]*?)\*\*\s*\r?\n\s*URL:\s*([^\s\n]+)/g;
  const entries = [...text.matchAll(entryPattern)];
  const items = entries.map(toCandidate).filter(Boolean);
  if (!items.length) {
    throw tagged('上游搜索结果格式无法解析', 'OBJECT_UPSTREAM_ERROR');
  }
  return items;
}

function dedupeByRef(items) {
  const seen = new Set();
  const result = [];
  for (const item of items) {
    if (!seen.has(item.ref)) {
      seen.add(item.ref);
      result.push(item);
    }
  }
  return result;
}

function limitResults(items, options) {
  const limit = options?.recallLimit;
  if (!Number.isFinite(limit) || limit < 0) return items;
  return items.slice(0, Math.floor(limit));
}

function failure(started, message) {
  return {
    ok: false,
    latencyMs: Date.now() - started,
    error: { kind: 'api', message },
  };
}

async function search(query, options, ctx) {
  const started = Date.now();
  try {
    const keyword = String(query ?? '').trim();
    if (!keyword) {
      return failure(started, '查询词不能为空');
    }
    const text = await callTool(ctx, 'search_collections', { keyword });
    const candidates = dedupeByRef(parseSearch(text));
    const results = limitResults(candidates, options);
    return { ok: true, latencyMs: Date.now() - started, results };
  } catch (error) {
    return failure(started, error?.message || '搜索知乎收藏夹失败');
  }
}

export const engine = {
  id: `gateway.search:${ENGINE_NAME}`,
  group: 'gateway.search',
  name: ENGINE_NAME,
  displayName: '知乎收藏夹搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['技术', '人工智能', '职场'],
    },
  ],
  runtime: {
    kind: 'search',
    search,
  },
};

export async function resolve(address, _options, ctx) {
  const match = /^collection=(\d+)$/.exec(address);
  if (!match) {
    throw tagged('未知的收藏夹地址', 'OBJECT_INVALID_REF');
  }
  const id = match[1];
  const text = await callTool(ctx, 'get_collection_info', {
    collection_url: collectionUrl(id),
  });
  const data = parseCollectionInfo(text, id);
  return { type: 'collection', data };
}
