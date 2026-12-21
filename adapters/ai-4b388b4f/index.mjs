const ADAPTER = 'ai-4b388b4f';
const TOOL = {
  requirement: 'ai_4b388b4f_get_requirement',
  topics: 'ai_4b388b4f_list_topics',
  searchCompliance: 'ai_4b388b4f_search_compliance',
  article: 'ai_4b388b4f_get_article'
};

function fail(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

function unwrap(value) {
  if (value && typeof value === 'object' && !Array.isArray(value) &&
      value.result && typeof value.result === 'object' &&
      value.slug === undefined && value.question === undefined &&
      value.article === undefined && value.text === undefined) {
    return value.result;
  }
  return value;
}

function resultText(r) {
  if (!Array.isArray(r.content)) return '';
  return r.content.map((c) => (c && c.text) || '').join('').trim();
}

function parseResult(r) {
  if (r.structuredContent !== undefined && r.structuredContent !== null) {
    return unwrap(r.structuredContent);
  }
  const text = resultText(r);
  if (!text) throw fail('OBJECT_NOT_FOUND', '上游返回空内容');
  try {
    return unwrap(JSON.parse(text));
  } catch {
    return text;
  }
}

async function callTool(ctx, name, args) {
  let r;
  try {
    r = await ctx.mcp.call(name, args);
  } catch (err) {
    throw new Error('上游调用失败：' + ((err && err.message) || '未知错误'));
  }
  if (r && r.isError) {
    const msg = resultText(r) || '上游返回错误';
    const code = /未找到|不存在|not found|no such/i.test(msg) ? 'OBJECT_NOT_FOUND' : 'OBJECT_UNAVAILABLE';
    throw fail(code, msg);
  }
  return parseResult(r);
}

function normalizeItems(data) {
  if (Array.isArray(data)) return data;
  if (!data || typeof data !== 'object') return [];
  for (const key of ['topics', 'results', 'items', 'matches', 'requirements', 'data']) {
    if (Array.isArray(data[key])) return data[key];
  }
  return [];
}

function normalizeQuestion(value) {
  return String(value || '')
    .replace(/\s+/g, '')
    .replace(/[，。？、；：,.?!;:“”"'（）()《》\/-]/g, '')
    .toLowerCase();
}

function oneLine(value, max = 600) {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  return text.length > max ? text.slice(0, max - 1) + '…' : text;
}

async function findSlugByQuestion(question, ctx) {
  const target = normalizeQuestion(question);
  const topics = normalizeItems(await callTool(ctx, TOOL.topics, {}));
  const exact = topics.find((it) => it && it.slug && normalizeQuestion(it.question) === target);
  if (exact) return exact.slug;
  const hits = normalizeItems(await callTool(ctx, TOOL.searchCompliance, { query: question }));
  const first = hits.find((it) => it && it.slug);
  return first ? first.slug : null;
}

async function fetchRequirement(slug, ctx) {
  const data = await callTool(ctx, TOOL.requirement, { slug });
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw fail('OBJECT_NOT_FOUND', '上游未返回有效问答对象');
  }
  if (!data.slug && !data.question) {
    throw fail('OBJECT_NOT_FOUND', '上游问答对象缺少标识');
  }
  return { type: 'answer', data };
}

async function resolveAnswer(identifier, ctx) {
  const text = identifier.trim();
  if (!text) throw fail('OBJECT_INVALID_REF', '问答地址为空');
  if (/^[a-z0-9][a-z0-9-]*$/i.test(text)) {
    return fetchRequirement(text, ctx);
  }
  const slug = await findSlugByQuestion(text, ctx);
  if (!slug) throw fail('OBJECT_NOT_FOUND', '未找到对应的合规问答');
  return fetchRequirement(slug, ctx);
}

function hasArticleContent(data) {
  if (typeof data === 'string') return data.trim().length > 0;
  if (!data || typeof data !== 'object') return false;
  return ['text', 'content', 'body', 'quote'].some((k) => typeof data[k] === 'string' && data[k].trim());
}

async function resolveLaw(address, ctx) {
  const match = /^([^/]+)\/([^/]+)$/.exec(address.trim());
  if (!match) throw fail('OBJECT_INVALID_REF', '法规地址应为 法规名称/条号');
  const law = match[1].trim();
  const article = match[2].trim();
  const data = await callTool(ctx, TOOL.article, { law, article });
  if (!hasArticleContent(data)) throw fail('OBJECT_NOT_FOUND', '未找到该条文原文');
  const normalized = typeof data === 'string' ? { law, article, text: data } : data;
  return { type: 'law', data: normalized };
}

export async function resolve(address, _context, ctx) {
  const answer = /^answer=([\s\S]+)$/.exec(address);
  if (answer) return resolveAnswer(answer[1], ctx);
  const law = /^law=([\s\S]+)$/.exec(address);
  if (law) return resolveLaw(law[1], ctx);
  throw fail('OBJECT_INVALID_REF', '未知地址');
}

function basisSummary(item) {
  if (!Array.isArray(item.legal_basis)) return '';
  return item.legal_basis
    .map((b) => {
      if (!b) return '';
      const head = [b.law, b.article].filter(Boolean).join(' ');
      return head ? head + (b.quote ? '：' + b.quote : '') : '';
    })
    .filter(Boolean)
    .join('；');
}

function toSearchResults(items, limit) {
  const out = [];
  for (const item of items) {
    if (!item || !item.slug) continue;
    const parts = [item.question, item.short_answer, basisSummary(item)].filter(Boolean);
    out.push({
      ref: `${ADAPTER}@answer=${item.slug}`,
      text: oneLine(parts.join(' —— '))
    });
    if (out.length >= limit) break;
  }
  return out;
}

export const engine = {
  id: 'gateway.search:ai-4b388b4f',
  group: 'gateway.search',
  name: 'ai-4b388b4f',
  displayName: 'AI 合规问答检索',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: ['上线 AI 客服要不要备案', 'AI 生成内容标识', '深度合成 实名']
  }],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const start = Date.now();
      const q = String(query || '').trim();
      if (!q) {
        return { ok: false, latencyMs: Date.now() - start, error: { kind: 'invalid', message: '查询不能为空' } };
      }
      try {
        const data = await callTool(ctx, TOOL.searchCompliance, { query: q });
        const limit = options && Number.isInteger(options.recallLimit) && options.recallLimit > 0
          ? options.recallLimit : 10;
        const results = toSearchResults(normalizeItems(data), limit);
        return { ok: true, latencyMs: Date.now() - start, results };
      } catch (err) {
        return {
          ok: false,
          latencyMs: Date.now() - start,
          error: { kind: 'api', message: (err && err.message) || '检索失败' }
        };
      }
    }
  }
};
