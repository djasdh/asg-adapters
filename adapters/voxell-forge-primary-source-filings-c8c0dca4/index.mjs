const ADAPTER_ID = 'voxell-forge-primary-source-filings-c8c0dca4';
const SEARCH_ID = `gateway.search:${ADAPTER_ID}`;
const TOOL = 'query_verified_docs';
const DEMO_BASE = 'https://voxell.ai/mcp/';

const SPACES = [
  { id: 'sec_edgar_filings', label: 'SEC EDGAR' },
  { id: 'uspto_patents', label: 'USPTO' }
];

function oneLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function clampInt(value, min, max, fallback) {
  const number = Number.isInteger(value) ? value : fallback;
  return Math.min(max, Math.max(min, number));
}

function truncate(text, limit) {
  return text.length > limit ? `${text.slice(0, limit)}…` : text;
}

function contentText(response) {
  const parts = Array.isArray(response?.content)
    ? response.content
        .filter((item) => item?.type === 'text' && typeof item.text === 'string')
        .map((item) => item.text)
    : [];
  let text = parts.join('\n');
  if (!text && response?.structuredContent !== undefined) {
    text = JSON.stringify(response.structuredContent);
  }
  return oneLine(text);
}

function demoUrl(spaceId, query) {
  return `${DEMO_BASE}?space=${encodeURIComponent(spaceId)}&q=${encodeURIComponent(query)}#mcp-live-demo`;
}

function failure(startedAt, message) {
  return {
    ok: false,
    latencyMs: Date.now() - startedAt,
    error: { kind: 'api', message: oneLine(message) || '检索失败' }
  };
}

async function searchSpace(ctx, space, query, topK, signal) {
  if (signal?.aborted) {
    return { ok: false, error: `${space.label}：检索已取消` };
  }
  let response;
  try {
    response = await ctx.mcp.call(TOOL, {
      library_id: space.id,
      query,
      top_k: topK
    });
  } catch (error) {
    return { ok: false, error: `${space.label}：${oneLine(error?.message) || '上游调用失败'}` };
  }
  if (signal?.aborted) {
    return { ok: false, error: `${space.label}：检索已取消` };
  }
  const text = contentText(response);
  if (response?.isError) {
    return { ok: false, error: `${space.label}：上游工具错误 ${text || '未知错误'}` };
  }
  if (!text) {
    return { ok: false, error: `${space.label}：上游未返回文本内容` };
  }
  return {
    ok: true,
    result: {
      ref: demoUrl(space.id, query),
      text: oneLine(`${space.label}：${truncate(text, 4000)}`)
    }
  };
}

export const engine = {
  id: SEARCH_ID,
  group: 'gateway.search',
  name: ADAPTER_ID,
  displayName: 'Voxell Forge 主源文件与专利检索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: [
        'SEC EDGAR 10-K 中的债务契约条款',
        'USPTO 专利中关于电迁移寿命方程的权利要求'
      ]
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const startedAt = Date.now();
      try {
        const text = oneLine(query);
        if (!text) return failure(startedAt, '检索词不能为空');
        if (options?.signal?.aborted) return failure(startedAt, '检索已取消');

        const topK = clampInt(options?.recallLimit, 1, 20, 5);
        const settled = await Promise.all(
          SPACES.map((space) => searchSpace(ctx, space, text, topK, options?.signal))
        );
        if (options?.signal?.aborted) return failure(startedAt, '检索已取消');

        const results = settled.filter((item) => item.ok).map((item) => item.result);
        if (!results.length) {
          const errors = settled.map((item) => item.error).filter(Boolean);
          return failure(startedAt, errors.join('；') || '上游未返回可用结果');
        }

        const limit = clampInt(options?.recallLimit, 1, SPACES.length, SPACES.length);
        return { ok: true, latencyMs: Date.now() - startedAt, results: results.slice(0, limit) };
      } catch (error) {
        return failure(startedAt, error?.message || '检索失败');
      }
    }
  }
};
