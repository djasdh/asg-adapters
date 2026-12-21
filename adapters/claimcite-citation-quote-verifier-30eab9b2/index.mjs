const TOOL = 'claimcite_check_citations';
const QUOTE_PAIRS = [['「', '」'], ['“', '”'], ['"', '"']];
const DOI_RE = /^10\.\d{4,9}\/\S+$/;
const PMID_RE = /^\d{1,9}$/;
const ARXIV_RE = /^(?:\d{4}\.\d{4,5}|[a-z-]+(?:\.[a-z]{2})?\/\d{7})(?:v\d+)?$/i;

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function isAuthText(text) {
  return /unauthori[sz]ed|forbidden|401|403|apify|authorization|bearer|token/i.test(text);
}

function decodePart(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    throw fail('OBJECT_INVALID_REF', '引用地址包含无效的百分号编码');
  }
}

function parseTarget(raw) {
  const split = raw.indexOf(':');
  const kind = split > 0 ? raw.slice(0, split) : '';
  const id = split > 0 ? raw.slice(split + 1) : '';
  if (kind === 'doi' && DOI_RE.test(id)) return { kind, id };
  if (kind === 'pmid' && PMID_RE.test(id)) return { kind, id };
  if (kind === 'arxiv' && ARXIV_RE.test(id)) return { kind, id };
  throw fail('OBJECT_INVALID_REF', '仅支持 citation=doi:...、citation=pmid:... 或 citation=arxiv:...');
}

function parseAddress(address) {
  const match = /^citation=([^?]+)(?:\?(.*))?$/.exec(address);
  if (!match) throw fail('OBJECT_INVALID_REF', '未知 citation 地址');
  const target = parseTarget(decodePart(match[1]));
  const query = new URLSearchParams(match[2] || '');
  const lang = query.get('lang') || 'zh';
  if (lang !== 'zh' && lang !== 'en') {
    throw fail('OBJECT_INVALID_REF', 'lang 仅支持 zh 或 en');
  }
  return { ...target, quote: query.get('quote') || null, lang };
}

function quotePrefix(quote) {
  if (!quote) return '';
  for (const [open, close] of QUOTE_PAIRS) {
    if (!quote.includes(close)) return `${open}${quote}${close} `;
  }
  throw fail('OBJECT_INVALID_REF', '引文同时包含所有可用引号，无法安全编码');
}

function buildText(target) {
  const prefix = quotePrefix(target.quote);
  if (target.kind === 'doi') return `${prefix}doi:${target.id}`;
  if (target.kind === 'pmid') return `${prefix}PMID: ${target.id}`;
  return `${prefix}arXiv:${target.id}`;
}

function validateReport(value) {
  if (!value || typeof value !== 'object' || !Array.isArray(value.findings)) {
    throw fail('OBJECT_INVALID_RESPONSE', '上游报告缺少 findings 数组');
  }
  return value;
}

function parseJson(raw) {
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw fail('OBJECT_INVALID_RESPONSE', '上游返回内容不是合法 JSON');
  }
  return validateReport(parsed);
}

function readReport(response) {
  if (response?.isError) {
    const message = (response.content || [])
      .map((item) => item.text)
      .filter(Boolean)
      .join('\n') || '上游引文核查失败';
    throw fail(isAuthText(message) ? 'OBJECT_AUTH_REQUIRED' : 'OBJECT_UPSTREAM_ERROR', message);
  }
  if (typeof response?.structuredContent === 'string') {
    return parseJson(response.structuredContent);
  }
  if (response?.structuredContent && typeof response.structuredContent === 'object') {
    return validateReport(response.structuredContent);
  }
  const text = (response?.content || []).find((item) => item.type === 'text')?.text;
  if (typeof text !== 'string') {
    throw fail('OBJECT_INVALID_RESPONSE', '上游未返回文本报告');
  }
  return parseJson(text);
}

export async function resolve(address, { signal, version }, ctx) {
  const target = parseAddress(address);
  const args = {
    text: buildText(target),
    format: 'json',
    lang: target.lang,
    web: false,
    search: false,
    no_cache: false
  };
  let response;
  try {
    response = await ctx.mcp.call(TOOL, args);
  } catch (error) {
    const message = String(error?.message || error);
    if (isAuthText(message)) throw fail('OBJECT_AUTH_REQUIRED', message);
    throw error;
  }
  const report = readReport(response);
  if (report.findings.length !== 1) {
    throw fail('OBJECT_INVALID_REF', '该输入核查出多条引用，请避免在 quote 中放入其他引用标识');
  }
  return {
    type: 'citation',
    data: {
      query: {
        kind: target.kind,
        id: target.id,
        quote: target.quote,
        lang: target.lang
      },
      summary: report.summary ?? null,
      coverage: report.coverage ?? null,
      finding: report.findings[0]
    }
  };
}
