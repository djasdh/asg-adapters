const ADAPTER = 'japan-financial-watch-570950a6';
const PRODUCT = 'japan-ir-evidence';
const STATUS = 'jfw_status';
const QUOTE = 'jfw_quote';
const METRICS = new Set(['revenue', 'operating_income', 'net_income']);

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function decodePart(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    throw fail('OBJECT_INVALID_REF', '地址包含无效的百分号编码');
  }
}

function companyRef(id) {
  return `company=${encodeURIComponent(id)}`;
}

function evidenceRef(kind, item) {
  const parts = [item.code, item.docId, item.period, item.metric].map(encodeURIComponent);
  return `${kind}=${parts.join('/')}`;
}

function parseCompany(address) {
  if (!address.startsWith('company=')) return null;
  const id = decodePart(address.slice('company='.length)).trim();
  if (!id || id.length > 200) {
    throw fail('OBJECT_INVALID_REF', 'company 标识为空或过长');
  }
  return id;
}

function parseEvidence(address, kind) {
  const prefix = `${kind}=`;
  if (!address.startsWith(prefix)) return null;

  const parts = address.slice(prefix.length).split('/');
  if (parts.length !== 4) {
    throw fail('OBJECT_INVALID_REF', `${kind} 地址应包含 code/docId/period/metric 四段`);
  }

  const [code, docId, period, metric] = parts.map(decodePart);
  const valid = code && docId && METRICS.has(metric) && /^\d{4}-\d{2}(?:-\d{2})?$/.test(period);
  if (!valid) {
    throw fail('OBJECT_INVALID_REF', `${kind} 的代码、文档、期间或指标无效`);
  }

  return { code, docId, period, metric };
}

function isRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function contentText(result) {
  if (!Array.isArray(result?.content)) return '';
  return result.content
    .filter((part) => part && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n');
}

function upstreamError(result) {
  const message = contentText(result).slice(0, 500) || '上游工具返回错误';
  const authPattern = /unauthor|forbidden|payment|402|credential|api[ _-]?key/i;
  const code = authPattern.test(message) ? 'OBJECT_AUTH_REQUIRED' : 'UPSTREAM_ERROR';
  return fail(code, message);
}

function payload(result) {
  if (result && result.structuredContent != null) return result.structuredContent;

  const text = contentText(result);
  if (!text) throw fail('UPSTREAM_INVALID_RESPONSE', '上游未返回可解析内容');

  try {
    return JSON.parse(text);
  } catch {
    throw fail('UPSTREAM_INVALID_RESPONSE', '上游文本内容不是 JSON');
  }
}

async function callPayload(ctx, tool, args) {
  const result = await ctx.mcp.call(tool, args);
  if (!result || result.isError) throw upstreamError(result);

  const data = payload(result);
  if (!isRecord(data)) {
    throw fail('UPSTREAM_INVALID_RESPONSE', '上游响应不是对象');
  }
  return data;
}

function findKey(value, key, depth = 0) {
  if (!value || typeof value !== 'object' || depth > 6) return undefined;

  const own = value[key];
  if (typeof own === 'string' && own) return own;

  for (const child of Object.values(value)) {
    const hit = findKey(child, key, depth + 1);
    if (hit) return hit;
  }
  return undefined;
}

function companyMarker(data) {
  return (
    findKey(data, 'corporateNumber') ||
    findKey(data, 'edinetCode') ||
    findKey(data, 'issuerJa')
  );
}

function isCompanyIdentifier(value) {
  return (
    /^\d{13}$/.test(value) ||
    /^E\d+$/i.test(value) ||
    value.includes('.') ||
    /[^\x00-\x7F]/.test(value)
  );
}

function evidenceArgs(item) {
  return {
    product: PRODUCT,
    code: item.code,
    docId: item.docId,
    period: item.period,
    metric: item.metric,
    summaryOnly: true,
  };
}

async function companyData(ctx, id) {
  const data = await callPayload(ctx, STATUS, {
    product: PRODUCT,
    code: id,
    summaryOnly: true,
  });

  if (!companyMarker(data)) {
    throw fail('OBJECT_NOT_FOUND', '上游未匹配到该公司，可能不在覆盖目录中');
  }
  return data;
}

async function evidenceData(ctx, item) {
  return callPayload(ctx, STATUS, evidenceArgs(item));
}

async function quoteData(ctx, item) {
  const status = await callPayload(ctx, STATUS, evidenceArgs(item));
  const releaseId = findKey(status, 'releaseId');
  if (!releaseId) {
    throw fail('OBJECT_NOT_FOUND', '上游未返回可用于估价的 releaseId');
  }
  return callPayload(ctx, QUOTE, { ...evidenceArgs(item), releaseId });
}

function searchText(data) {
  return JSON.stringify(data).replace(/\s+/g, ' ').slice(0, 1200);
}

export async function resolve(address, _options, ctx) {
  if (typeof address !== 'string') {
    throw fail('OBJECT_INVALID_REF', '地址必须是字符串');
  }

  const company = parseCompany(address);
  if (company !== null) {
    return { type: 'company', data: await companyData(ctx, company) };
  }

  const earnings = parseEvidence(address, 'earnings');
  if (earnings !== null) {
    const data = await evidenceData(ctx, earnings);
    if (!isCompanyIdentifier(earnings.code)) return { type: 'earnings', data };
    return {
      type: 'earnings',
      data,
      links: { company: { ref: companyRef(earnings.code), text: '公司' } },
    };
  }

  const price = parseEvidence(address, 'price');
  if (price !== null) {
    const data = await quoteData(ctx, price);
    return {
      type: 'price',
      data,
      links: { earnings: { ref: evidenceRef('earnings', price), text: '对应决算证据' } },
    };
  }

  throw fail('OBJECT_INVALID_REF', '未知地址；支持 company=、earnings= 和 price=');
}

export const engine = {
  id: 'gateway.search:japan-financial-watch-570950a6',
  group: 'gateway.search',
  name: 'japan-financial-watch-570950a6',
  displayName: '日本上市公司精确查找',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['株式会社キーエンス', '1180301018771', 'corporate.kakaku.com'],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, _options, ctx) {
      const started = Date.now();
      const elapsed = () => Math.max(1, Date.now() - started);
      const id = typeof query === 'string' ? query.trim() : '';

      if (!id || id.length > 200) {
        return {
          ok: false,
          latencyMs: elapsed(),
          error: {
            kind: 'api',
            message: 'query 必须是一个精确的公司名称、法人番号、EDINET 代码或网站域名',
          },
        };
      }

      try {
        const data = await companyData(ctx, id);
        return {
          ok: true,
          latencyMs: elapsed(),
          results: [{ ref: `${ADAPTER}@${companyRef(id)}`, text: searchText(data) }],
        };
      } catch (error) {
        return {
          ok: false,
          latencyMs: elapsed(),
          error: {
            kind: 'api',
            message: error instanceof Error ? error.message : '上游查询失败',
          },
        };
      }
    },
  },
};
