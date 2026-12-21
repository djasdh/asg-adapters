const ADAPTER_ID = 'webz-io-news-answers-2466a8ed';
const SOURCE = 'webz_news_answers_answer';
const MAX_QUERY_CHARS = 750;
const MAX_QUERY_WORDS = 100;
const MAX_SEARCH_TEXT = 1200;

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function invalidRef(message = '未知地址') {
  return fail('OBJECT_INVALID_REF', message);
}

function isAuthMessage(message) {
  return /(unauthori[sz]ed|forbidden|sign[ -]?in|oauth|bearer|api[ _-]?token|access[ _-]?token|webz[ _-]?token|\b401\b|\b403\b)/i.test(String(message || ''));
}

function mapUpstreamFailure(message) {
  if (isAuthMessage(message)) {
    return fail('OBJECT_AUTH_REQUIRED', '需要 Webz.io 登录或 API 令牌');
  }
  return fail('UPSTREAM_ERROR', String(message || '上游调用失败'));
}

function throwIfAborted(signal) {
  if (signal && signal.aborted) {
    throw fail('REQUEST_ABORTED', '请求已取消');
  }
}

function validateQuery(query) {
  if (typeof query !== 'string') {
    throw fail('INVALID_QUERY', '问题必须是字符串');
  }
  const trimmed = query.trim();
  const words = trimmed ? trimmed.split(/\s+/).length : 0;
  if (!trimmed) {
    throw fail('INVALID_QUERY', '问题不能为空');
  }
  if (trimmed.length > MAX_QUERY_CHARS) {
    throw fail('INVALID_QUERY', `问题不能超过 ${MAX_QUERY_CHARS} 个字符`);
  }
  if (words > MAX_QUERY_WORDS) {
    throw fail('INVALID_QUERY', `问题不能超过 ${MAX_QUERY_WORDS} 个词`);
  }
  return trimmed;
}

function encodeAnswerRef(query, detailed) {
  const encoded = encodeURIComponent(query);
  return `${ADAPTER_ID}@answer=${encoded}${detailed ? '&detailed=true' : ''}`;
}

function decodeAnswerAddress(address) {
  const match = /^answer=([^&]+)(?:&detailed=(true|false))?$/.exec(address);
  if (!match) {
    throw invalidRef('答案地址格式错误');
  }
  let query;
  try {
    query = decodeURIComponent(match[1]);
  } catch {
    throw invalidRef('答案地址中的问题编码无效');
  }
  return {
    query: validateQuery(query),
    detailed: match[2] === 'true',
  };
}

function resultText(result) {
  if (!result || !Array.isArray(result.content)) {
    return '';
  }
  return result.content
    .map((part) => (part && typeof part.text === 'string' ? part.text : ''))
    .filter(Boolean)
    .join('\n')
    .trim();
}

function tryJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function pickAnswerText(value) {
  if (typeof value === 'string') {
    return value.trim();
  }
  if (!value || typeof value !== 'object') {
    return '';
  }
  for (const key of ['answer', 'text', 'content']) {
    if (typeof value[key] === 'string' && value[key].trim()) {
      return value[key].trim();
    }
  }
  return '';
}

function parsePayload(result) {
  const rawText = resultText(result);
  const structured =
    result && result.structuredContent && typeof result.structuredContent === 'object'
      ? result.structuredContent
      : null;

  if (rawText) {
    const parsed = tryJson(rawText);
    if (parsed && typeof parsed === 'object') {
      const fromJson = pickAnswerText(parsed);
      if (fromJson) {
        return { text: fromJson, structured: parsed };
      }
    } else if (typeof parsed === 'string' && parsed.trim()) {
      return { text: parsed.trim(), structured: null };
    }
    return { text: rawText, structured };
  }

  const fromStructured = pickAnswerText(structured);
  if (fromStructured) {
    return { text: fromStructured, structured };
  }
  throw fail('UPSTREAM_ERROR', '上游未返回可读的答案文本');
}

function extractStyle(text) {
  const match = /^\s*Style:\s*(short|detailed)\b/i.exec(text);
  return match ? match[1].toLowerCase() : 'unknown';
}

function asCount(value) {
  const number = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  return Number.isInteger(number) && number >= 0 ? number : null;
}

function extractTotalResults(text, structured) {
  const direct = structured
    ? asCount(structured.total_results ?? structured.totalResults)
    : null;
  if (direct !== null) {
    return direct;
  }
  const match = /\btotal_results\b\s*["']?\s*[:=]\s*["']?(\d+)/i.exec(text);
  return match ? Number(match[1]) : null;
}

async function callAnswer(query, detailed, ctx, signal) {
  throwIfAborted(signal);
  let result;
  try {
    result = await ctx.mcp.call(SOURCE, { query, detailed });
  } catch (err) {
    throw mapUpstreamFailure(err && err.message);
  }
  throwIfAborted(signal);
  if (result && result.isError) {
    throw mapUpstreamFailure(resultText(result) || '上游返回错误');
  }
  const payload = parsePayload(result);
  return {
    query,
    detailed: Boolean(detailed),
    style: extractStyle(payload.text),
    text: payload.text,
    totalResults: extractTotalResults(payload.text, payload.structured),
  };
}

function normalizeRecallLimit(value) {
  if (value === undefined || value === null) {
    return 1;
  }
  const number = Number(value);
  if (!Number.isFinite(number)) {
    return 1;
  }
  return number <= 0 ? 0 : 1;
}

function searchText(query, answer) {
  const body = String(answer).replace(/\s+/g, ' ').trim();
  const text = `${query} — ${body}`;
  return text.length > MAX_SEARCH_TEXT ? `${text.slice(0, MAX_SEARCH_TEXT - 1)}…` : text;
}

export async function resolve(address, { signal } = {}, ctx) {
  if (typeof address !== 'string') {
    throw invalidRef();
  }
  const { query, detailed } = decodeAnswerAddress(address);
  const data = await callAnswer(query, detailed, ctx, signal);
  return { type: 'answer', data };
}

export const engine = {
  id: 'gateway.search:webz-news-answers',
  group: 'gateway.search',
  name: 'webz-news-answers',
  displayName: 'Webz.io News Answers',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: [
        'Why has Nvidia been under regulatory scrutiny in the past week?',
        'What has been happening with global climate policy this week?'
      ],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options = {}, ctx) {
      const started = Date.now();
      try {
        const question = validateQuery(query);
        if (normalizeRecallLimit(options.recallLimit) === 0) {
          return { ok: true, latencyMs: Date.now() - started, results: [] };
        }
        throwIfAborted(options.signal);
        const data = await callAnswer(question, false, ctx, options.signal);
        return {
          ok: true,
          latencyMs: Date.now() - started,
          results: [
            {
              ref: encodeAnswerRef(question, false),
              text: searchText(question, data.text),
            },
          ],
        };
      } catch (err) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: {
            kind: 'api',
            message: err && err.message ? err.message : '搜索失败',
          },
        };
      }
    },
  },
};
