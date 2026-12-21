const ID = 'chiostro-legal-ai-7ad9a066';
const TOOL = 'chiostro_legal_ai_7ad9a066_chiedi_a_chiostro';
const CITATION_KEYS = [
  'citations',
  'citazioni',
  'sources',
  'fonti',
  'references',
  'riferimenti',
  'bibliography',
  'bibliografia'
];

function fail(message, code) {
  throw Object.assign(new Error(message), code ? { code } : {});
}

function isObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isContainer(value, depth) {
  return isObject(value) && depth <= 3;
}

function decodeQuestion(raw) {
  let question;
  try {
    question = decodeURIComponent(raw);
  } catch {
    fail('问题编码无效，应使用 URL 编码', 'OBJECT_INVALID_REF');
  }
  if (!question.trim()) fail('问题不能为空', 'OBJECT_INVALID_REF');
  return question;
}

function parseRef(address) {
  const match = /^(answer|citation)=(.+)$/.exec(address);
  if (!match) fail('未知地址', 'OBJECT_INVALID_REF');
  const raw = match[2];
  if (match[1] === 'answer') {
    return { kind: 'answer', question: decodeQuestion(raw) };
  }
  const cut = raw.lastIndexOf(':');
  const ordinal = Number(raw.slice(cut + 1));
  if (cut < 1 || !Number.isInteger(ordinal) || ordinal < 1) {
    fail('引用地址格式应为 citation=<URL 编码的问题>:<序号>', 'OBJECT_INVALID_REF');
  }
  return {
    kind: 'citation',
    question: decodeQuestion(raw.slice(0, cut)),
    ordinal
  };
}

function responseText(r) {
  const content = Array.isArray(r?.content) ? r.content : [];
  return content
    .filter(part => part?.type === 'text')
    .map(part => part.text)
    .join('\n')
    .trim();
}

function upstreamError(r) {
  const message = responseText(r) || 'Chiostro 请求失败';
  if (/auth|login|sign.?in|token|401|403|account|subscription|abbonamento|accesso/i.test(message)) {
    return Object.assign(new Error(message), { code: 'OBJECT_AUTH_REQUIRED' });
  }
  return new Error(message);
}

function tryJson(text) {
  try {
    const parsed = JSON.parse(text);
    if (isObject(parsed)) return parsed;
  } catch {
    return null;
  }
  return null;
}

function parsePayload(r) {
  if (r?.isError) throw upstreamError(r);
  const structured = r?.structuredContent;
  if (isObject(structured)) return structured;
  const text = responseText(r);
  if (!text) throw new Error('Chiostro 返回空响应');
  return tryJson(text) ?? { text };
}

async function ask(question, ctx) {
  const response = await ctx.mcp.call(TOOL, { domanda: question });
  return parsePayload(response);
}

function findCitationArray(node, depth = 0) {
  if (!isContainer(node, depth)) return null;
  for (const key of CITATION_KEYS) {
    if (Array.isArray(node[key])) return node[key];
  }
  for (const value of Object.values(node)) {
    const found = findCitationArray(value, depth + 1);
    if (found) return found;
  }
  return null;
}

function answerRef(question) {
  return `${ID}@answer=${encodeURIComponent(question)}`;
}

function citationLinks(data, question) {
  const list = findCitationArray(data) ?? [];
  const links = {};
  list.forEach((_, index) => {
    const number = index + 1;
    links[`citation_${number}`] = {
      ref: `${ID}@citation=${encodeURIComponent(question)}:${number}`,
      text: `第 ${number} 条引用`
    };
  });
  return links;
}

function citationData(item, number) {
  if (isObject(item)) return { numero: number, ...item };
  return { numero: number, contenuto: item ?? null };
}

function resolveCitation(data, ref) {
  const list = findCitationArray(data);
  if (!Array.isArray(list) || ref.ordinal > list.length) {
    fail('该回答没有指定序号的引用', 'OBJECT_NOT_FOUND');
  }
  return {
    type: 'citation',
    data: citationData(list[ref.ordinal - 1], ref.ordinal),
    links: {
      answer: {
        ref: answerRef(ref.question),
        text: '查看完整回答'
      }
    }
  };
}

export async function resolve(address, _options, ctx) {
  const ref = parseRef(address);
  const data = await ask(ref.question, ctx);
  if (ref.kind === 'answer') {
    return {
      type: 'answer',
      data,
      links: citationLinks(data, ref.question)
    };
  }
  return resolveCitation(data, ref);
}
