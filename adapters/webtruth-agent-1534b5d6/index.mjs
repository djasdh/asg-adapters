const ADAPTER_ID = 'webtruth-agent-1534b5d6';
const CATALOG_TOOL = 'get_service_catalog';
const CITATION_TOOL = 'verify_citations';
const CATALOG_KEYS = ['tools', 'services', 'items', 'catalog', 'apis', 'endpoints', 'data'];
const RESULT_KEYS = ['results', 'items', 'verifications', 'citations', 'result', 'data'];

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function isObject(value) {
  return value !== null && typeof value === 'object';
}

function resultText(result) {
  if (!Array.isArray(result?.content)) return '';
  return result.content
    .map((part) => (typeof part?.text === 'string' ? part.text : ''))
    .filter(Boolean)
    .join('\n')
    .trim();
}

function parseResult(result) {
  if (result?.structuredContent != null) return result.structuredContent;
  const text = resultText(result);
  if (!text) throw fail('上游返回空响应');
  try {
    return JSON.parse(text);
  } catch {
    throw fail('上游响应不是合法 JSON');
  }
}

function upstreamFail(message) {
  const code = /x402|\b402\b|payment required/i.test(message) ? 'OBJECT_PAYMENT_REQUIRED' : undefined;
  return fail(message, code);
}

async function callTool(ctx, tool, args, signal) {
  let result;
  try {
    result = await ctx.mcp.call(tool, args, { signal });
  } catch (error) {
    throw upstreamFail(String(error?.message || '上游调用失败'));
  }
  if (result?.isError) {
    throw upstreamFail(resultText(result) || `上游工具 ${tool} 调用失败`);
  }
  return parseResult(result);
}

function asRecord(entry) {
  if (typeof entry === 'string' && entry.trim()) return { name: entry.trim() };
  return isObject(entry) && !Array.isArray(entry) ? entry : null;
}

function entryName(entry) {
  const record = asRecord(entry);
  if (!record) return null;
  for (const key of ['name', 'tool', 'tool_name', 'id', 'slug', 'endpoint', 'path']) {
    const value = record[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return null;
}

function findCatalogArray(value, depth = 0) {
  if (Array.isArray(value)) return value;
  if (!isObject(value) || depth > 2) return null;
  for (const key of CATALOG_KEYS) {
    const child = value[key];
    if (child === undefined) continue;
    const found = findCatalogArray(child, depth + 1);
    if (found) return found;
  }
  return null;
}

function catalogEntries(value) {
  const list = findCatalogArray(value);
  if (list) return list;
  const single = asRecord(value);
  if (single && entryName(single)) return [single];
  throw fail('服务目录响应中没有可识别的 API 条目');
}

function tokens(query) {
  return String(query || '').toLowerCase().split(/\s+/).filter(Boolean);
}

function searchableText(entry) {
  try {
    return JSON.stringify(entry).toLowerCase();
  } catch {
    return String(entryName(entry) || '').toLowerCase();
  }
}

function oneLine(value, max = 500) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function textField(value, max) {
  return typeof value === 'string' ? oneLine(value, max) : '';
}

function numberOrText(value) {
  if (typeof value === 'string' || typeof value === 'number') return oneLine(value, 80);
  return '';
}

function firstDescription(record) {
  return record.description ?? record.summary ?? record.title;
}

function candidateText(entry, name) {
  const record = asRecord(entry) || {};
  const description = textField(firstDescription(record), 240);
  const endpoint = textField(record.endpoint, 80);
  const price = numberOrText(record.price);
  const fields = [description, endpoint && `endpoint=${endpoint}`, price && `price=${price}`].filter(Boolean);
  return oneLine(fields.length ? `${name} — ${fields.join('; ')}` : name, 600);
}

function decodePart(value, label) {
  try {
    return decodeURIComponent(value);
  } catch {
    throw fail(`${label} 编码无效`, 'OBJECT_INVALID_REF');
  }
}

function parseHttpUrl(value) {
  const url = value.trim();
  if (!url) throw fail('citation 地址缺少 URL', 'OBJECT_INVALID_REF');
  try {
    const parsed = new URL(url);
    if (!['http:', 'https:'].includes(parsed.protocol)) {
      throw fail('citation 仅支持 http/https URL', 'OBJECT_INVALID_REF');
    }
    return url;
  } catch (error) {
    if (error?.code) throw error;
    throw fail('citation 的 URL 无效', 'OBJECT_INVALID_REF');
  }
}

function parseCitationRef(raw) {
  const sep = raw.indexOf('|');
  if (sep <= 0 || sep === raw.length - 1) {
    throw fail('citation 地址应为 <URL编码的页面地址>|<URL编码的声明或引文>', 'OBJECT_INVALID_REF');
  }
  const url = parseHttpUrl(decodePart(raw.slice(0, sep), 'url'));
  const claim = decodePart(raw.slice(sep + 1), 'claim').trim();
  if (!claim) throw fail('citation 地址缺少声明或引文', 'OBJECT_INVALID_REF');
  return { url, claim_or_quote: claim };
}

function looksLikeCitation(record) {
  return ['url', 'claim_or_quote', 'verdict', 'decision', 'matched', 'injection'].some((key) => key in record);
}

function firstNestedResult(child) {
  if (Array.isArray(child)) return asRecord(child[0]);
  return isObject(child) ? firstVerification(child) : null;
}

function firstVerification(value) {
  if (Array.isArray(value)) return asRecord(value[0]);
  const record = asRecord(value);
  if (!record) return null;
  if (looksLikeCitation(record)) return record;
  for (const key of RESULT_KEYS) {
    const found = firstNestedResult(record[key]);
    if (found) return found;
  }
  return null;
}

function errorMessage(value) {
  if (!isObject(value)) return '';
  if (value.ok !== false && value.success !== false) return '';
  const raw = value.error;
  const message = typeof raw === 'string' ? raw : raw?.message;
  return String(message || value.message || '');
}

async function resolveApi(raw, signal, ctx) {
  const name = decodePart(raw, 'api').trim();
  if (!name) throw fail('api 地址缺少 API 名称', 'OBJECT_INVALID_REF');
  const entries = catalogEntries(await callTool(ctx, CATALOG_TOOL, {}, signal));
  const found = entries.find((entry) => entryName(entry) === name);
  const data = asRecord(found);
  if (!data) throw fail(`服务目录中不存在 API：${name}`, 'OBJECT_NOT_FOUND');
  return { type: 'api', data };
}

async function resolveCitation(raw, signal, ctx) {
  const item = parseCitationRef(raw);
  const response = await callTool(ctx, CITATION_TOOL, { items: [item] }, signal);
  const failure = errorMessage(response);
  if (failure) throw fail(failure);
  const data = firstVerification(response);
  if (!data) throw fail('上游未返回引用核验结果', 'OBJECT_NOT_FOUND');
  return { type: 'citation', data };
}

export async function resolve(address, { signal } = {}, ctx) {
  const sep = String(address || '').indexOf('=');
  if (sep <= 0) throw fail('未知对象地址', 'OBJECT_INVALID_REF');
  const type = address.slice(0, sep);
  const raw = address.slice(sep + 1);
  if (type === 'api') return resolveApi(raw, signal, ctx);
  if (type === 'citation') return resolveCitation(raw, signal, ctx);
  throw fail(`未知对象类型：${type}`, 'OBJECT_INVALID_REF');
}

export const engine = {
  id: 'gateway.search:webtruth',
  group: 'gateway.search',
  name: 'webtruth',
  displayName: 'WebTruth 服务目录',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['verify citations', 'domain intel', 'academic DOI', 'agent readiness'],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const terms = tokens(query);
        if (!terms.length) throw fail('查询不能为空');
        const listing = await callTool(ctx, CATALOG_TOOL, {}, options?.signal);
        const entries = catalogEntries(listing);
        const limit = Math.min(Math.max(Number(options?.recallLimit) || 10, 1), 50);
        const results = entries
          .map((entry) => {
            const name = entryName(entry);
            const matched = name && terms.every((term) => searchableText(entry).includes(term));
            return matched ? { entry, name } : null;
          })
          .filter(Boolean)
          .slice(0, limit)
          .map(({ entry, name }) => ({
            ref: `${ADAPTER_ID}@api=${encodeURIComponent(name)}`,
            text: candidateText(entry, name),
          }));
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: String(error?.message || '搜索失败') },
        };
      }
    },
  },
};
