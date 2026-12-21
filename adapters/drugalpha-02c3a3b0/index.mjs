const ADAPTER_ID = 'drugalpha-02c3a3b0';
const RESOLVE_TOOL = 'resolve_entities';

function codedError(message, code) {
  return Object.assign(new Error(message), { code });
}

function upstreamText(res) {
  if (!res) return '';
  if (typeof res.content === 'string') return res.content;
  if (!Array.isArray(res.content)) return '';
  return res.content
    .filter((item) => item && item.type === 'text')
    .map((item) => item.text || '')
    .join('\n');
}

function upstreamFailure(res) {
  const message = upstreamText(res) || '上游 resolve_entities 调用失败';
  const authPattern = /unauthori[sz]ed|oauth|invalid[_ ]token|forbidden|401|403|auth/i;
  const code = authPattern.test(message) ? 'OBJECT_AUTH_REQUIRED' : 'OBJECT_UPSTREAM_ERROR';
  return codedError(message, code);
}

function unwrap(res) {
  if (!res || res.isError) throw upstreamFailure(res);
  let data = res.structuredContent;
  if (data == null) {
    try {
      data = JSON.parse(upstreamText(res));
    } catch {
      throw codedError('上游返回内容不是可解析的 JSON', 'OBJECT_UPSTREAM_ERROR');
    }
  }
  if (data === null || typeof data !== 'object') {
    throw codedError('上游返回内容不是对象或集合', 'OBJECT_UPSTREAM_ERROR');
  }
  return data;
}

function firstString(...values) {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return null;
}

function kindOf(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
  const raw = obj.type ?? obj.entity_type ?? obj.kind ?? obj.category;
  const label = typeof raw === 'string' ? raw.toLowerCase() : '';
  if (/compan|公司/.test(label)) return 'company';
  if (/drug|medic|药/.test(label)) return 'drug';
  if (obj.ticker || obj.stock_code || obj.company_name) return 'company';
  if (obj.drug_name || obj.generic_name || obj.development_code) return 'drug';
  return null;
}

function nameOf(obj) {
  return firstString(
    obj.name,
    obj.canonical_name,
    obj.display_name,
    obj.company_name,
    obj.drug_name,
    obj.standard_name,
    obj.generic_name,
    obj.english_name,
    obj.zh_name,
    obj.chinese_name,
    obj.title
  );
}

function aliasNames(obj) {
  const raw = obj.aliases ?? obj.synonyms ?? obj.also_known_as ?? obj.aka;
  const list = Array.isArray(raw) ? raw : raw == null ? [] : [raw];
  return list
    .map((item) => {
      if (typeof item === 'string') return item.trim();
      if (!item || typeof item !== 'object') return '';
      return firstString(item.name, item.alias, item.value) || '';
    })
    .filter(Boolean);
}

function norm(value) {
  return String(value).normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');
}

function walkCandidates(node, depth, out) {
  if (depth > 5 || node == null || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const item of node) {
      if (kindOf(item) && nameOf(item)) out.push(item);
      else walkCandidates(item, depth + 1, out);
    }
    return;
  }
  for (const value of Object.values(node)) {
    walkCandidates(value, depth + 1, out);
  }
}

function candidatesOf(data) {
  const out = [];
  if (kindOf(data) && nameOf(data)) out.push(data);
  else walkCandidates(data, 0, out);
  return out;
}

function uniqueObjects(objects) {
  const seen = new Set();
  const out = [];
  for (const obj of objects) {
    const key = JSON.stringify(obj);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(obj);
  }
  return out;
}

function matchesName(obj, target) {
  const targetNorm = norm(target);
  return [nameOf(obj), ...aliasNames(obj)].some((value) => value && norm(value) === targetNorm);
}

function parseAddress(address) {
  const match = /^(company|drug)=(.+)$/.exec(String(address ?? ''));
  if (!match) throw codedError('未知地址，地址应为 company=<名称> 或 drug=<名称>', 'OBJECT_INVALID_REF');
  let name;
  try {
    name = decodeURIComponent(match[2]).trim();
  } catch {
    throw codedError('对象地址中的名称编码无效', 'OBJECT_INVALID_REF');
  }
  if (!name) throw codedError('对象地址中的名称不能为空', 'OBJECT_INVALID_REF');
  return { kind: match[1], name };
}

function positiveLimit(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return 10;
  return Math.min(Math.floor(number), 50);
}

function candidateLine(obj, kind) {
  const name = nameOf(obj);
  const parts = [`[${kind === 'company' ? '公司' : '药物'}] ${name}`];
  const ticker = kind === 'company'
    ? firstString(obj.ticker, obj.stock_code, obj.symbol)
    : null;
  if (ticker) parts.push(`代码 ${ticker}`);
  const aliases = aliasNames(obj).filter((item) => norm(item) !== norm(name)).slice(0, 4);
  if (aliases.length) parts.push(`别名 ${aliases.join('、')}`);
  return parts.join(' | ').replace(/[\r\n]+/g, ' ');
}

async function callResolve(query, ctx) {
  const res = await ctx.mcp.call(RESOLVE_TOOL, { query });
  return unwrap(res);
}

export async function resolve(address, { signal, version }, ctx) {
  const parsed = parseAddress(address);
  const data = await callResolve(parsed.name, ctx);
  const matches = uniqueObjects(
    candidatesOf(data).filter((obj) => kindOf(obj) === parsed.kind && matchesName(obj, parsed.name))
  );
  if (matches.length === 0) {
    throw codedError('未找到与地址精确匹配的对象', 'OBJECT_NOT_FOUND');
  }
  if (matches.length > 1) {
    throw codedError('存在多个同名对象，无法唯一确定读取目标', 'OBJECT_AMBIGUOUS');
  }
  return { type: parsed.kind, data: matches[0] };
}

export const engine = {
  id: 'gateway.search:drugalpha-02c3a3b0',
  group: 'gateway.search',
  name: 'drugalpha-02c3a3b0',
  displayName: 'DrugAlpha公司与药物识别',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['恒瑞医药', 'SKB264']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const q = String(query ?? '').trim();
        if (!q) return { ok: true, latencyMs: Date.now() - started, results: [] };
        const data = await callResolve(q, ctx);
        const limit = positiveLimit(options && options.recallLimit);
        const seen = new Set();
        const results = [];
        for (const obj of candidatesOf(data)) {
          const kind = kindOf(obj);
          const name = nameOf(obj);
          if (!kind || !name) continue;
          const key = `${kind}:${norm(name)}`;
          if (seen.has(key)) continue;
          seen.add(key);
          results.push({
            ref: `${ADAPTER_ID}@${kind}=${encodeURIComponent(name)}`,
            text: candidateLine(obj, kind)
          });
          if (results.length >= limit) break;
        }
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: {
            kind: 'api',
            message: error && error.message ? error.message : '查询失败'
          }
        };
      }
    }
  }
};
