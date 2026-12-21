const ADAPTER_ID = 'teletraff-docs-aeeec165';
const LIST_TOOL = 'teletraff_docs_list_guides';
const GET_TOOL = 'teletraff_docs_get_guide';

function contentText(response) {
  const parts = Array.isArray(response?.content) ? response.content : [];
  return parts
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
}

function failure(response) {
  const message = contentText(response)
    || JSON.stringify(response?.structuredContent ?? response ?? {});
  return Object.assign(new Error(`上游读取失败: ${message.slice(0, 300)}`), {
    code: /not.?found|404|no such|unknown guide/i.test(message)
      ? 'OBJECT_NOT_FOUND'
      : (/unauth|forbidden|401|403|\bauth/i.test(message)
        ? 'OBJECT_AUTH_REQUIRED'
        : 'OBJECT_UPSTREAM_ERROR')
  });
}

function readPayload(response) {
  if (response?.isError) throw failure(response);
  if (response?.structuredContent != null) return response.structuredContent;
  const text = contentText(response);
  if (!text) throw new Error('上游返回空内容');
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

function guideArray(payload) {
  const candidates = [
    payload?.guides,
    payload?.items,
    payload?.data?.guides,
    payload?.data?.items,
    payload?.data,
    payload?.results,
    payload
  ];
  const found = candidates.find(Array.isArray);
  if (!found) throw new Error('上游列表响应中没有可识别的文档数组');
  return found.filter((item) => item && typeof item === 'object' && !Array.isArray(item));
}

function guideId(guide) {
  for (const key of ['id', 'guide_id', 'slug', 'key', 'uuid']) {
    const value = guide?.[key];
    if ((typeof value === 'string' && value.trim()) || typeof value === 'number') {
      return String(value).trim();
    }
  }
  throw new Error('上游文档条目缺少可用标识');
}

function guideTitle(guide) {
  for (const key of ['title', 'name', 'heading', 'question']) {
    const value = guide?.[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return `文档 ${guideId(guide)}`;
}

function guideSummary(guide) {
  for (const key of ['description', 'summary', 'excerpt', 'intro']) {
    const value = guide?.[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  const tags = guide?.tags;
  return Array.isArray(tags) ? tags.join(' ') : '';
}

function searchableText(guide) {
  return [
    guideId(guide),
    guideTitle(guide),
    guideSummary(guide),
    Array.isArray(guide.tags) ? guide.tags.join(' ') : '',
    typeof guide.category === 'string' ? guide.category : ''
  ].join(' ').toLowerCase();
}

function oneLine(text, maxLength) {
  return String(text).replace(/\s+/g, ' ').trim().slice(0, maxLength);
}

function documentRef(id) {
  return `${ADAPTER_ID}@document=${encodeURIComponent(id)}`;
}

function parseDocumentAddress(address) {
  const match = /^document=(.+)$/.exec(address);
  if (!match) {
    throw Object.assign(new Error('未知文档地址'), { code: 'OBJECT_INVALID_REF' });
  }
  let id;
  try {
    id = decodeURIComponent(match[1]).trim();
  } catch {
    throw Object.assign(new Error('文档地址编码无效'), { code: 'OBJECT_INVALID_REF' });
  }
  if (!id) {
    throw Object.assign(new Error('文档地址缺少标识'), { code: 'OBJECT_INVALID_REF' });
  }
  return id;
}

function unwrapDocument(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('上游文档响应不是对象');
  }
  for (const key of ['guide', 'document', 'data']) {
    const value = payload[key];
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  }
  return payload;
}

export async function resolve(address, { signal, version }, ctx) {
  const id = parseDocumentAddress(address);
  const response = await ctx.mcp.call(GET_TOOL, { id }, { signal });
  if (response?.isError) throw failure(response);
  const payload = readPayload(response);
  const data = unwrapDocument(payload);
  return { type: 'document', data };
}

export const engine = {
  id: 'gateway.search:teletraff-docs-aeeec165',
  group: 'gateway.search',
  name: 'teletraff-docs-aeeec165',
  displayName: 'TeleTraff 文档',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['Telegram limits', 'API reference', 'module guides']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const startedAt = Date.now();
      try {
        const response = await ctx.mcp.call(LIST_TOOL, {}, { signal: options?.signal });
        if (response?.isError) throw failure(response);
        const guides = guideArray(readPayload(response));
        const terms = String(query ?? '').toLowerCase().split(/\s+/).filter(Boolean);
        const matched = guides.filter((guide) => {
          const haystack = searchableText(guide);
          return terms.every((term) => haystack.includes(term));
        });
        const requested = Number(options?.recallLimit);
        const limit = Number.isFinite(requested)
          ? Math.min(Math.max(Math.floor(requested), 1), 50)
          : 10;
        const results = matched.slice(0, limit).map((guide) => {
          const title = guideTitle(guide);
          const summary = guideSummary(guide);
          const text = oneLine(summary ? `${title} — ${summary}` : title, 600);
          return { ref: documentRef(guideId(guide)), text: text || `文档 ${guideId(guide)}` };
        });
        return { ok: true, latencyMs: Date.now() - startedAt, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - startedAt,
          error: { kind: 'api', message: error?.message || '文档搜索失败' }
        };
      }
    }
  }
};
