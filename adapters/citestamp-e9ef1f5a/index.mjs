const DOI_PATTERN = /^10\.\d{4,9}\/\S+$/;
const MAX_CITATION_LENGTH = 4000;

function invalidRef(message) {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function upstreamError(tool, detail) {
  const text = typeof detail === 'string' ? detail.trim().slice(0, 300) : '';
  const authFailure = /401|unauthor|forbidden/i.test(text);
  const suffix = text ? `：${text}` : '';
  return Object.assign(
    new Error(`CiteStamp 的 ${tool} 调用失败${suffix}`),
    { code: authFailure ? 'OBJECT_AUTH_REQUIRED' : 'OBJECT_UPSTREAM' }
  );
}

function decodePart(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function resultText(result) {
  if (!result || !Array.isArray(result.content)) return undefined;
  const block = result.content.find(
    (item) => item && item.type === 'text' && typeof item.text === 'string'
  );
  return block ? block.text : undefined;
}

function extractResult(tool, result) {
  if (result.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }
  const text = resultText(result);
  if (text === undefined || text.trim() === '') {
    throw upstreamError(tool, '响应没有可解析的内容');
  }
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

async function callTool(ctx, tool, args) {
  let result;
  try {
    result = await ctx.mcp.call(tool, args);
  } catch (cause) {
    if (cause && cause.name === 'AbortError') throw cause;
    throw upstreamError(tool, cause && cause.message ? cause.message : String(cause));
  }
  if (!result || result.isError) {
    throw upstreamError(tool, resultText(result) || '工具返回错误');
  }
  return extractResult(tool, result);
}

async function fetchPaper(doi, ctx) {
  const referenceCheck = await callTool(ctx, 'check_reference', { reference: doi });
  const retraction = await callTool(ctx, 'retraction_listing', { doi, limit: 0 });
  return {
    type: 'paper',
    data: {
      doi,
      reference_check: referenceCheck,
      retraction
    }
  };
}

async function fetchCitation(reference, ctx) {
  const check = await callTool(ctx, 'check_reference', { reference });
  return {
    type: 'citation',
    data: {
      reference,
      reference_check: check
    }
  };
}

async function resolvePaper(raw, ctx) {
  const doi = decodePart(raw).trim().replace(/^doi:\s*/i, '');
  if (!DOI_PATTERN.test(doi)) {
    throw invalidRef('paper 地址需要有效的 DOI，例如 10.1038/nature14539');
  }
  return fetchPaper(doi, ctx);
}

async function resolveCitation(raw, ctx) {
  const reference = decodePart(raw).trim();
  if (!reference || reference.length > MAX_CITATION_LENGTH) {
    throw invalidRef('citation 地址需要非空且不超过 4000 字符的引文');
  }
  return fetchCitation(reference, ctx);
}

const HANDLERS = {
  paper: resolvePaper,
  citation: resolveCitation
};

export async function resolve(address, _options, ctx) {
  if (typeof address !== 'string') {
    throw invalidRef('地址必须是字符串');
  }
  const separator = address.indexOf('=');
  if (separator <= 0) {
    throw invalidRef('地址格式应为 paper=<DOI> 或 citation=<URL 编码的引文>');
  }
  const type = address.slice(0, separator);
  const handler = HANDLERS[type];
  if (!handler) {
    throw invalidRef(`未知对象类型：${type}`);
  }
  return handler(address.slice(separator + 1), ctx);
}
