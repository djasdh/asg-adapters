const ADAPTER_ID = 'howtoromania-524b02e8';
const UPSTREAM_TOOLS = {
  lookupCompany: 'lookup_company',
  getLegalAct: 'get_legal_act',
  searchLegislation: 'search_legislation'
};

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function oneLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function resultText(result) {
  const parts = [];
  if (Array.isArray(result?.content)) {
    for (const item of result.content) {
      if (typeof item?.text === 'string' && item.text.trim()) parts.push(item.text.trim());
    }
  }
  return parts.join('\n');
}

function classifyError(message) {
  if (/401|403|unauthor|invalid.{0,20}(api.?key|token)|missing.{0,20}authorization|bearer|credential/i.test(message)) {
    return 'OBJECT_AUTH_REQUIRED';
  }
  if (/402|out of credits|credit balance|quota|rate.?limit|too many requests|429/i.test(message)) {
    return 'OBJECT_QUOTA_EXCEEDED';
  }
  if (/404|not found|no .{0,30}found|does not exist|unknown cui|nu (a fost )?g[aă]sit/i.test(message)) {
    return 'OBJECT_NOT_FOUND';
  }
  return 'OBJECT_UPSTREAM_ERROR';
}

function parseResult(result) {
  if (!isRecord(result)) throw fail('上游未返回结果', 'OBJECT_UPSTREAM_ERROR');
  if (result.isError) {
    const message = resultText(result) || '上游工具返回错误';
    throw fail(message, classifyError(message));
  }
  let data = result.structuredContent;
  if (data == null) {
    const text = resultText(result);
    if (!text) throw fail('上游返回空结果', 'OBJECT_UPSTREAM_ERROR');
    try {
      data = JSON.parse(text);
    } catch {
      throw fail('上游返回了非 JSON 文本', 'OBJECT_UPSTREAM_ERROR');
    }
  }
  return data;
}

function isParamError(message) {
  return /invalid params|invalid argument|missing required|required (property|parameter|argument|field)|unknown (argument|parameter)|unexpected (argument|parameter|property)|validation (error|failed)|must be provided|is required/i.test(message);
}

async function callWithFallback(ctx, tool, variants, signal) {
  let last = null;
  for (let index = 0; index < variants.length; index += 1) {
    const result = await ctx.mcp.call(tool, variants[index], { signal });
    last = result;
    const message = resultText(result);
    const canRetry = result?.isError && isParamError(message) && index < variants.length - 1;
    if (!canRetry) return result;
  }
  return last;
}

function normalizeCui(raw) {
  const match = /^(?:RO)?\s*(\d{2,10})$/i.exec(raw);
  if (!match) throw fail('公司地址中的 CUI 必须是 2 到 10 位数字，可带 RO 前缀', 'OBJECT_INVALID_REF');
  return match[1];
}

async function resolveCompany(address, ctx, signal) {
  const cui = normalizeCui(address);
  const result = await ctx.mcp.call(UPSTREAM_TOOLS.lookupCompany, { cui }, { signal });
  const data = parseResult(result);
  if (!isRecord(data) || Object.keys(data).length === 0) {
    throw fail('未找到该公司', 'OBJECT_NOT_FOUND');
  }
  return { type: 'company', data };
}

async function resolveLaw(address, ctx, signal) {
  const match = /^(\d+)$/.exec(address);
  if (!match) throw fail('法规地址必须使用数字法规 ID', 'OBJECT_INVALID_REF');
  const actId = Number(match[1]);
  const variants = [{ actId }, { id: actId }];
  const result = await callWithFallback(ctx, UPSTREAM_TOOLS.getLegalAct, variants, signal);
  const data = parseResult(result);
  if (!isRecord(data) || Object.keys(data).length === 0) {
    throw fail('未找到该法规', 'OBJECT_NOT_FOUND');
  }
  return { type: 'law', data };
}

export async function resolve(address, { signal }, ctx) {
  const match = /^(company|law)=(.+)$/.exec(address);
  if (!match) throw fail('未知地址，应为 company=<cui> 或 law=<act_id>', 'OBJECT_INVALID_REF');
  if (match[1] === 'company') return resolveCompany(match[2].trim(), ctx, signal);
  return resolveLaw(match[2].trim(), ctx, signal);
}

function extractSearchItems(data) {
  if (Array.isArray(data)) return data;
  if (!isRecord(data)) return [];
  const fields = ['results', 'acts', 'items', 'legislation', 'data'];
  for (const field of fields) {
    const value = data[field];
    if (Array.isArray(value)) return value;
    if (isRecord(value)) {
      for (const nested of ['results', 'acts', 'items', 'legislation']) {
        if (Array.isArray(value[nested])) return value[nested];
      }
    }
  }
  return [];
}

function itemActId(item) {
  const raw = item?.actId ?? item?.act_id ?? item?.lawId ?? item?.legalActId ?? item?.id;
  const text = String(raw ?? '').trim();
  return /^\d+$/.test(text) ? text : null;
}

function itemTitle(item) {
  const raw = item?.title ?? item?.name ?? item?.denumire ?? item?.citation;
  return oneLine(raw);
}

function itemText(item, title) {
  const extras = [item?.citation, item?.status, item?.summary, item?.description]
    .map(oneLine)
    .filter((part) => part && part !== title);
  const unique = [...new Set(extras)];
  return oneLine([title, ...unique].join(' — ')).slice(0, 600);
}

function toSearchResults(data, limit) {
  const results = [];
  const seen = new Set();
  for (const item of extractSearchItems(data)) {
    if (results.length >= limit) break;
    if (!isRecord(item)) continue;
    const actId = itemActId(item);
    const title = itemTitle(item);
    if (!actId || !title || seen.has(actId)) continue;
    seen.add(actId);
    results.push({
      ref: `${ADAPTER_ID}@law=${actId}`,
      text: itemText(item, title)
    });
  }
  return results;
}

function recallLimitOf(options) {
  const requested = Number(options?.recallLimit);
  if (!Number.isFinite(requested) || requested < 1) return 10;
  return Math.min(Math.floor(requested), 50);
}

export const engine = {
  id: 'gateway.search:howtoromania-524b02e8',
  group: 'gateway.search',
  name: 'howtoromania-524b02e8',
  displayName: 'HowToRomania 法规检索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['Legea 31/1990', 'Codul fiscal', 'OUG 195/2002']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const startedAt = Date.now();
      try {
        const cleanQuery = oneLine(query);
        if (!cleanQuery) throw fail('检索词不能为空', 'OBJECT_INVALID_REF');
        const variants = [{ query: cleanQuery }, { q: cleanQuery }];
        const result = await callWithFallback(
          ctx,
          UPSTREAM_TOOLS.searchLegislation,
          variants,
          options?.signal
        );
        const data = parseResult(result);
        return {
          ok: true,
          latencyMs: Date.now() - startedAt,
          results: toSearchResults(data, recallLimitOf(options))
        };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - startedAt,
          error: { kind: 'api', message: error?.message || String(error) }
        };
      }
    }
  }
};
