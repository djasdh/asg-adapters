const ADAPTER_ID = 'china-tax-knowledge-base-284154bc';

const TOOL_SEARCH = 'china_tax_search_evidence';
const TOOL_SOURCE = 'china_tax_get_source';
const TOOL_CLAUSE = 'china_tax_get_clause';
const TOOL_ACCOUNT = 'china_tax_get_account_status';

const AUTH_PATTERN = /未授权|unauthori[sz]ed|forbidden|401|403|登录|授权|token|api[\s_-]?key/i;
const NOT_FOUND_PATTERN = /未找到|未查得|查无|无匹配|不存在|未命中|not[\s_-]?found|no such/i;

function makeRef(address) {
  return ADAPTER_ID + '@' + address;
}

function invalidRef() {
  return Object.assign(new Error('未知地址'), { code: 'OBJECT_INVALID_REF' });
}

function singleLine(value) {
  return String(value).replace(/\s+/g, ' ').trim();
}

function firstString(...values) {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

function safeDecode(raw) {
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

function decodePart(raw, maxLength) {
  if (typeof raw !== 'string' || !raw) throw invalidRef();
  const decoded = safeDecode(raw);
  if (decoded === null) throw invalidRef();
  const value = decoded.trim();
  if (!value || value.length > maxLength) throw invalidRef();
  if (/[\u0000-\u001f\u007f]/.test(value)) throw invalidRef();
  return value;
}

function contentText(res) {
  const items = Array.isArray(res && res.content) ? res.content : [];
  for (const item of items) {
    if (item && typeof item.text === 'string' && item.text.trim()) return item.text;
  }
  return '';
}

function upstreamError(res) {
  const text = contentText(res) || '上游工具返回错误';
  return new Error(singleLine(text).slice(0, 400));
}

function responseJson(res) {
  if (res && res.structuredContent && typeof res.structuredContent === 'object') {
    return res.structuredContent;
  }
  const text = contentText(res);
  if (!text) throw new Error('上游响应为空');
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('上游响应不是有效 JSON');
  }
}

function payloadOf(res) {
  if (res && res.isError) throw upstreamError(res);
  const env = responseJson(res);
  const result = env && env.result && typeof env.result === 'object' ? env.result : env;
  if (!result || result.payload === undefined || result.payload === null) {
    throw new Error('上游响应缺少 payload');
  }
  return result.payload;
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isSourceId(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= 80;
}

function errorCode(message) {
  if (AUTH_PATTERN.test(message)) return 'OBJECT_AUTH_REQUIRED';
  if (NOT_FOUND_PATTERN.test(message)) return 'OBJECT_NOT_FOUND';
  return undefined;
}

function normalize(err, fallback) {
  if (err && err.code === 'OBJECT_INVALID_REF') return err;
  const raw = err && err.message ? err.message : fallback;
  const message = singleLine(raw).slice(0, 400) || fallback;
  const error = new Error(message);
  const code = errorCode(message);
  if (code) error.code = code;
  return error;
}

function errorMessage(err) {
  const raw = err && err.message ? err.message : '上游读取失败';
  return singleLine(raw).slice(0, 400) || '上游读取失败';
}

function clampInt(value, min, max, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(number)));
}

function payloadHits(payload) {
  if (Array.isArray(payload)) return payload;
  if (payload && Array.isArray(payload.hits)) return payload.hits;
  return [];
}

function hitToResult(hit) {
  if (!hit || typeof hit !== 'object') return null;
  const id = firstString(hit.canonical_document_id, hit.primary_document_number);
  if (!id) return null;
  const title = firstString(hit.title, hit.document_title, hit.name);
  const number = firstString(hit.primary_document_number, hit.doc_number);
  const detail = firstString(hit.snippet, hit.summary, hit.excerpt, hit.evidence_coordinate);
  const joined = [title, number, detail].filter(Boolean).join(' | ') || id;
  const text = singleLine(joined).slice(0, 500);
  return { ref: makeRef('document=' + encodeURIComponent(id)), text };
}

function documentSummary(doc) {
  const keys = [
    'canonical_document_id',
    'title',
    'document_title',
    'primary_document_number',
    'version_id',
  ];
  const summary = {};
  for (const key of keys) {
    if (doc[key] !== undefined && doc[key] !== null) summary[key] = doc[key];
  }
  return summary;
}

async function resolveDocument(raw, ctx) {
  const identifier = decodePart(raw, 160);
  try {
    const payload = payloadOf(await ctx.mcp.call(TOOL_SOURCE, { identifier }));
    if (!isObject(payload)) throw new Error('上游未返回文档对象');
    return { type: 'document', data: payload };
  } catch (err) {
    throw normalize(err, '文档读取失败');
  }
}

async function resolveLaw(raw, ctx) {
  const slash = raw.lastIndexOf('/');
  if (slash <= 0) throw invalidRef();
  const identifier = decodePart(raw.slice(0, slash), 160);
  const locator = decodePart(raw.slice(slash + 1), 80);
  try {
    const doc = payloadOf(await ctx.mcp.call(TOOL_SOURCE, { identifier }));
    const sourceId = isObject(doc) ? doc.canonical_document_id : null;
    if (!isSourceId(sourceId)) throw new Error('上游未返回可用的 canonical_document_id');
    const clause = payloadOf(
      await ctx.mcp.call(TOOL_CLAUSE, { source_id: sourceId, locator }),
    );
    if (!isObject(clause)) throw new Error('上游未返回条款对象');
    return {
      type: 'law',
      data: { document: documentSummary(doc), clause },
      links: {
        document: {
          ref: makeRef('document=' + encodeURIComponent(sourceId)),
          text: firstString(
            doc.title,
            doc.document_title,
            doc.primary_document_number,
            sourceId,
          ),
        },
      },
    };
  } catch (err) {
    throw normalize(err, '条款读取失败');
  }
}

async function resolvePrice(raw, ctx) {
  if (raw !== 'account') throw invalidRef();
  try {
    const payload = payloadOf(await ctx.mcp.call(TOOL_ACCOUNT, {}));
    if (!isObject(payload)) throw new Error('上游未返回账号状态');
    return { type: 'price', data: payload };
  } catch (err) {
    throw normalize(err, '套餐额度读取失败');
  }
}

export async function resolve(address, { signal, version }, ctx) {
  if (typeof address !== 'string') throw invalidRef();
  if (signal && signal.aborted) throw new Error('读取已取消');
  if (address.startsWith('document=')) return resolveDocument(address.slice(9), ctx);
  if (address.startsWith('law=')) return resolveLaw(address.slice(4), ctx);
  if (address.startsWith('price=')) return resolvePrice(address.slice(6), ctx);
  throw invalidRef();
}

export const engine = {
  id: 'gateway.search:china-tax-knowledge-base-284154bc',
  group: 'gateway.search',
  name: 'china-tax-knowledge-base-284154bc',
  displayName: '中国财税知识库',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: [
        '增值税法 第二十三条 小规模纳税人 月销售额 10 万元 起征点',
        '企业会计准则第14号 收入 主要责任人 代理人',
      ],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        if (options && options.signal && options.signal.aborted) {
          throw new Error('搜索已取消');
        }
        const text = typeof query === 'string' ? query.trim() : '';
        if (!text || text.length > 500) throw new Error('query 需为 1–500 字');
        const topK = clampInt(options && options.recallLimit, 1, 8, 5);
        const response = await ctx.mcp.call(TOOL_SEARCH, { query: text, top_k: topK });
        const hits = payloadHits(payloadOf(response));
        const results = hits
          .slice(0, topK)
          .map(hitToResult)
          .filter(Boolean);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (err) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: errorMessage(err) },
        };
      }
    },
  },
};
