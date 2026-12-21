const ADAPTER_ID = 'promptdata-ec820bce';
const SOURCE = 'promptdata_answer';
const ID_FIELD = 'answer_id';

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

function codedError(message, code) {
  return Object.assign(new Error(message), { code });
}

function invalidRef(message) {
  return codedError(message, 'OBJECT_INVALID_REF');
}

function notFound(message) {
  return codedError(message, 'OBJECT_NOT_FOUND');
}

function invalidResponse(message) {
  return codedError(message, 'UPSTREAM_INVALID_RESPONSE');
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    throw invalidResponse('PromptData 返回了非 JSON 文本');
  }
}

function textOf(result) {
  const content = result?.content;
  if (!Array.isArray(content)) return '';
  return content
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
}

function classify(message) {
  if (/auth|unauthor|oauth|sign[\s-]?in|401|403/i.test(message)) return 'OBJECT_AUTH_REQUIRED';
  if (/not.?found|404/i.test(message)) return 'OBJECT_NOT_FOUND';
  return 'UPSTREAM_ERROR';
}

function failure(result, fallback) {
  const message = textOf(result) || fallback;
  return codedError(message, classify(message));
}

function unwrap(value) {
  if (!isObject(value)) throw invalidResponse('PromptData 返回内容不是对象');
  if (isObject(value.answer)) return { ...value, ...value.answer };
  if (isObject(value.data) && value.id === undefined) return { ...value, ...value.data };
  return value;
}

function responseData(result) {
  if (result?.isError) throw failure(result, 'PromptData 上游工具报错');
  const structured = result?.structuredContent;
  if (isObject(structured)) return unwrap(structured);
  const text = textOf(result);
  if (!text) throw invalidResponse('PromptData 返回空响应');
  return unwrap(parseJson(text));
}

function parseAnswerId(address) {
  const match = /^answer=([A-Za-z0-9][A-Za-z0-9._:-]{0,127})$/.exec(address);
  if (!match) throw invalidRef('未知的 PromptData answer 地址');
  return match[1];
}

function parseCitation(address) {
  const match = /^citation=([A-Za-z0-9][A-Za-z0-9._:-]{0,127})~(\d+)$/.exec(address);
  if (!match) throw invalidRef('未知的 PromptData citation 地址');
  const position = Number(match[2]);
  if (!Number.isSafeInteger(position)) throw invalidRef('引用位置无效');
  return { answerId: match[1], position };
}

function parseAddress(address) {
  if (typeof address !== 'string') throw invalidRef('地址必须是字符串');
  if (address.startsWith('answer=')) {
    return { kind: 'answer', answerId: parseAnswerId(address) };
  }
  if (address.startsWith('citation=')) {
    return { kind: 'citation', ...parseCitation(address) };
  }
  throw invalidRef('未知的 PromptData 地址');
}

function toAnswer(raw, answerId) {
  if (!isObject(raw)) throw invalidResponse('PromptData 答案不是对象');
  return { type: 'answer', data: { ...raw, id: answerId } };
}

function citationListOf(raw) {
  return raw.citations ?? raw.sources ?? raw.citation_sources;
}

function toCitation(raw, target) {
  const list = citationListOf(raw);
  if (!Array.isArray(list)) throw notFound('该答案不包含可寻址的引用列表');
  const item = list[target.position];
  if (!isObject(item)) throw notFound(`第 ${target.position} 条引用不存在`);
  return {
    type: 'citation',
    data: { ...item, answerId: target.answerId, position: target.position },
    links: {
      answer: {
        ref: `${ADAPTER_ID}@answer=${target.answerId}`,
        text: '所属答案'
      }
    }
  };
}

export async function resolve(address, _options, ctx) {
  const target = parseAddress(address);
  const result = await ctx.mcp.call(SOURCE, { [ID_FIELD]: target.answerId });
  const raw = responseData(result);
  if (target.kind === 'answer') return toAnswer(raw, target.answerId);
  return toCitation(raw, target);
}
