const ADAPTER_ID = 'flowleap-patent-ai-d77a4652';

const SOURCES = Object.freeze({
  patent: 'flowleap_patent_summary',
  citation: 'flowleap_citations',
  portfolio: 'flowleap_portfolio',
});

function fail(code, message, cause) {
  const error = new Error(message);
  error.code = code;
  if (cause) error.cause = cause;
  return error;
}

function makeRef(kind, value) {
  return `${ADAPTER_ID}@${kind}=${encodeURIComponent(value)}`;
}

function decodePart(raw, label) {
  let value;
  try {
    value = decodeURIComponent(raw);
  } catch (cause) {
    throw fail('OBJECT_INVALID_REF', `${label}地址编码无效`, cause);
  }
  const text = value.trim();
  if (!text) throw fail('OBJECT_INVALID_REF', `${label}不能为空`);
  if (/[\u0000-\u001f\u007f]/.test(text)) throw fail('OBJECT_INVALID_REF', `${label}包含非法控制字符`);
  return text;
}

function readPatentNumber(raw) {
  const value = decodePart(raw, '专利号');
  if (value.length > 100) throw fail('OBJECT_INVALID_REF', '专利号过长');
  if (!/^[A-Za-z0-9][A-Za-z0-9 .\/-]*$/.test(value)) {
    throw fail('OBJECT_INVALID_REF', '专利号格式无效');
  }
  return value;
}

function readApplicant(raw) {
  const value = decodePart(raw, '申请人');
  if (value.length > 200) throw fail('OBJECT_INVALID_REF', '申请人名称过长');
  return value;
}

function parseAddress(address) {
  const match = /^(patent|citation|portfolio)=(.+)$/.exec(String(address ?? ''));
  if (!match) throw fail('OBJECT_INVALID_REF', '地址必须为 patent=、citation= 或 portfolio=');
  return { kind: match[1], raw: match[2] };
}

function toolErrorText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  const text = content
    .filter((part) => part?.type === 'text')
    .map((part) => part.text)
    .join('\n')
    .trim();
  return text || '上游工具返回错误';
}

function classifyFailure(cause) {
  if (cause && typeof cause.code === 'string' && cause.code.startsWith('OBJECT_')) {
    return cause;
  }
  const message = cause instanceof Error ? cause.message : String(cause ?? '上游调用失败');
  const auth = /(?:^|\b)(?:401|unauthori[sz]ed|authenticat(?:e|ed|ion|ing)?|oauth|invalid[_\s-]?token)(?:\b|$)/i.test(message);
  const code = auth ? 'OBJECT_AUTH_REQUIRED' : 'UPSTREAM_ERROR';
  return fail(code, message || '上游调用失败', cause);
}

function extractPayload(result) {
  const structured = result?.structuredContent;
  if (structured && typeof structured === 'object') return structured;
  const content = Array.isArray(result?.content) ? result.content : [];
  const textPart = content.find((part) => part?.type === 'text' && typeof part.text === 'string');
  if (!textPart || !textPart.text.trim()) {
    throw fail('OBJECT_INVALID_RESPONSE', '上游未返回可解析的数据');
  }
  try {
    return JSON.parse(textPart.text);
  } catch (cause) {
    throw fail('OBJECT_INVALID_RESPONSE', '上游文本不是有效 JSON', cause);
  }
}

async function callTool(ctx, source, args) {
  let result;
  try {
    result = await ctx.mcp.call(source, args);
  } catch (cause) {
    throw classifyFailure(cause);
  }
  if (result?.isError === true) throw classifyFailure(new Error(toolErrorText(result)));
  return extractPayload(result);
}

function asRecord(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw fail('OBJECT_INVALID_RESPONSE', `${label}不是 JSON 对象`);
  }
  return value;
}

async function resolvePatent(number, ctx) {
  const payload = await callTool(ctx, SOURCES.patent, { patent_number: number });
  const data = asRecord(payload, '专利响应');
  return {
    type: 'patent',
    data,
    links: {
      citation: {
        ref: makeRef('citation', number),
        text: '该专利的前向引用报告',
      },
    },
  };
}

async function resolveCitation(number, ctx) {
  const payload = await callTool(ctx, SOURCES.citation, { patent_number: number });
  const data = Array.isArray(payload)
    ? { patentNumber: number, citations: payload }
    : asRecord(payload, '引用响应');
  return {
    type: 'citation',
    data,
    links: {
      patent: {
        ref: makeRef('patent', number),
        text: '被引专利',
      },
    },
  };
}

async function resolvePortfolio(applicant, ctx) {
  const payload = await callTool(ctx, SOURCES.portfolio, { applicant });
  const data = Array.isArray(payload)
    ? { applicant, portfolio: payload }
    : asRecord(payload, '组合响应');
  return { type: 'portfolio', data };
}

export async function resolve(address, _options, ctx) {
  const { kind, raw } = parseAddress(address);
  if (kind === 'portfolio') return resolvePortfolio(readApplicant(raw), ctx);
  const number = readPatentNumber(raw);
  if (kind === 'patent') return resolvePatent(number, ctx);
  return resolveCitation(number, ctx);
}
