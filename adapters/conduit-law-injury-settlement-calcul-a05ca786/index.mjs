const ADAPTER_ID = 'conduit-law-injury-settlement-calcul-a05ca786';

const ROUTES = Object.freeze({
  law: {
    source: 'conduit_law_check_state_injury_laws',
    label: '州伤害法律'
  },
  filing: {
    source: 'conduit_law_assess_injury_case_eligibility',
    label: '立案时效评估'
  }
});

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function resultText(result) {
  if (!Array.isArray(result?.content)) return '';
  return result.content
    .filter((item) => item?.type === 'text' && typeof item.text === 'string')
    .map((item) => item.text)
    .join('\n')
    .trim();
}

function upstreamMessage(result) {
  return resultText(result).slice(0, 500) || '上游未提供错误详情';
}

function extractData(result, label) {
  if (isObject(result?.structuredContent)) return result.structuredContent;

  const text = resultText(result);
  if (!text) throw fail('OBJECT_INVALID_RESPONSE', `${label}响应为空`);

  try {
    const parsed = JSON.parse(text);
    if (isObject(parsed)) return parsed;
  } catch {
    // 非 JSON 文本按原样保留
  }
  return { text };
}

export async function resolve(address, { signal } = {}, ctx) {
  if (signal?.aborted) throw fail('OBJECT_ABORTED', '读取已取消');

  const match = /^(law|filing)=([A-Za-z]{2})$/.exec(address);
  if (!match) {
    throw fail(
      'OBJECT_INVALID_REF',
      `无效地址，应为 ${ADAPTER_ID}@law=<州代码> 或 ${ADAPTER_ID}@filing=<州代码>`
    );
  }

  const type = match[1];
  const route = ROUTES[type];
  const state = match[2].toUpperCase();
  const result = await ctx.mcp.call(route.source, { state });

  if (signal?.aborted) throw fail('OBJECT_ABORTED', '读取已取消');
  if (result?.isError) {
    throw fail('OBJECT_UPSTREAM_ERROR', `${route.label}读取失败：${upstreamMessage(result)}`);
  }

  return { type, data: extractData(result, route.label) };
}
