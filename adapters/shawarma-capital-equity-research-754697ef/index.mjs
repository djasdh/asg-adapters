const SOURCES = Object.freeze({
  stock: 'shawarma_stock',
  filing: 'shawarma_filing',
  form: 'shawarma_form4',
  subtitle: 'shawarma_subtitle',
});

const TICKER_RE = /^[A-Za-z][A-Za-z0-9.-]{0,9}$/;
const ACCESSION_RE = /^\d{10}-\d{2}-\d{6}$/;
const SUBTITLE_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$/;

function invalid(message = '未知或无效的对象地址') {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function parseStock(raw) {
  if (!TICKER_RE.test(raw)) throw invalid('无效的股票代码');
  const ticker = raw.toUpperCase();
  return { type: 'stock', args: { ticker } };
}

function parseFiling(raw) {
  if (!ACCESSION_RE.test(raw)) throw invalid('无效的 SEC accession number');
  return { type: 'filing', args: { accession_number: raw } };
}

function parseForm(raw) {
  if (TICKER_RE.test(raw)) {
    return { type: 'form', args: { ticker: raw.toUpperCase() } };
  }
  if (ACCESSION_RE.test(raw)) {
    return { type: 'form', args: { accession_number: raw } };
  }
  throw invalid('无效的 Form 4 标识');
}

function parseSubtitle(raw) {
  if (!SUBTITLE_RE.test(raw)) throw invalid('无效的字幕标识');
  return { type: 'subtitle', args: { id: raw } };
}

function parseRef(address) {
  if (typeof address !== 'string') throw invalid();
  const at = address.indexOf('=');
  if (at <= 0) throw invalid();
  const type = address.slice(0, at);
  const raw = address.slice(at + 1);
  if (type === 'stock') return parseStock(raw);
  if (type === 'filing') return parseFiling(raw);
  if (type === 'form') return parseForm(raw);
  if (type === 'subtitle') return parseSubtitle(raw);
  throw invalid();
}

function failure(r) {
  const text = (r?.content ?? [])
    .map((part) => (typeof part?.text === 'string' ? part.text : ''))
    .filter(Boolean)
    .join(' ')
    .slice(0, 300);
  if (/401|403|auth|unauthor/i.test(text)) {
    return Object.assign(new Error('上游读取需要授权'), { code: 'OBJECT_AUTH_REQUIRED' });
  }
  if (/404|not found|no such|不存在/i.test(text)) {
    return Object.assign(new Error('对象在上游不存在'), { code: 'OBJECT_NOT_FOUND' });
  }
  return Object.assign(new Error(text ? `上游读取失败: ${text}` : '上游读取失败'), {
    code: 'OBJECT_UPSTREAM_ERROR',
  });
}

function normalize(r) {
  let data = r?.structuredContent;
  if (data == null) {
    const block = (r?.content ?? []).find(
      (part) => part?.type === 'text' && typeof part.text === 'string',
    );
    if (!block) throw Object.assign(new Error('上游未返回可解析内容'), { code: 'OBJECT_PARSE_ERROR' });
    try {
      data = JSON.parse(block.text);
    } catch {
      throw Object.assign(new Error('上游返回的不是有效 JSON'), { code: 'OBJECT_PARSE_ERROR' });
    }
  }
  if (Array.isArray(data)) return { items: data };
  if (data === null || typeof data !== 'object') {
    throw Object.assign(new Error('上游返回的数据不是对象'), { code: 'OBJECT_PARSE_ERROR' });
  }
  return data;
}

async function fetchObject(ctx, target) {
  const r = await ctx.mcp.call(SOURCES[target.type], target.args);
  if (!r || r.isError) throw failure(r);
  return normalize(r);
}

function pickTicker(data) {
  const candidates = [
    data.ticker,
    data.symbol,
    data.stock?.ticker,
    data.stock?.symbol,
    data.company?.ticker,
    data.security?.ticker,
  ];
  const found = candidates.find(
    (value) => typeof value === 'string' && TICKER_RE.test(value),
  );
  return found ? found.toUpperCase() : null;
}

function buildLinks(type, data) {
  if (type === 'stock') return null;
  const ticker = pickTicker(data);
  if (!ticker) return null;
  return {
    stock: {
      ref: `stock=${ticker}`,
      text: ticker,
    },
  };
}

export async function resolve(address, { signal, version }, ctx) {
  const target = parseRef(address);
  const data = await fetchObject(ctx, target);
  const result = { type: target.type, data };
  const links = buildLinks(target.type, data);
  if (links) result.links = links;
  return result;
}
