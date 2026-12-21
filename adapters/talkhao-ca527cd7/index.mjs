const ADAPTER_ID = 'talkhao-ca527cd7';
const OBJECT_TYPE = 'audio';
const LOOKUP_TOOL = 'look_up_word';

function messageOf(error) {
  return error instanceof Error ? error.message : String(error);
}

function invalidRef() {
  throw Object.assign(
    new Error(`地址必须为 ${ADAPTER_ID}@${OBJECT_TYPE}=<中文词语、拼音或释义>`),
    { code: 'OBJECT_INVALID_REF' }
  );
}

function parseAddress(address) {
  const prefix = `${OBJECT_TYPE}=`;
  if (typeof address !== 'string' || !address.startsWith(prefix)) invalidRef();
  try {
    const query = decodeURIComponent(address.slice(prefix.length)).trim();
    if (!query) invalidRef();
    return query;
  } catch {
    invalidRef();
  }
}

function makeRef(query) {
  return `${ADAPTER_ID}@${OBJECT_TYPE}=${encodeURIComponent(query)}`;
}

function normalizeQuery(query) {
  const value = typeof query === 'string' ? query.trim() : '';
  if (!value) throw new Error('查询文本不能为空');
  return value;
}

function textFromContent(content) {
  if (!Array.isArray(content)) return '';
  return content
    .map((part) => (part && typeof part.text === 'string' ? part.text : ''))
    .filter(Boolean)
    .join('\n');
}

function errorText(result) {
  return textFromContent(result && result.content) || '上游工具返回错误';
}

function payloadOf(result) {
  const structured = result && result.structuredContent;
  if (structured !== undefined) {
    const isEmptyObject = structured !== null &&
      typeof structured === 'object' &&
      !Array.isArray(structured) &&
      Object.keys(structured).length === 0;
    if (!isEmptyObject) return structured;
  }
  const text = textFromContent(result && result.content);
  if (text) return text;
  if (structured !== undefined) return structured;
  throw new Error('上游未返回内容');
}

async function lookup(query, ctx) {
  const result = await ctx.mcp.call(LOOKUP_TOOL, { query });
  if (!result) throw new Error('上游未返回响应');
  if (result.isError) throw new Error(errorText(result));
  return payloadOf(result);
}

function inlineText(payload) {
  const raw = typeof payload === 'string' ? payload : JSON.stringify(payload);
  const compact = String(raw).replace(/\s+/g, ' ').trim();
  if (!compact) throw new Error('上游返回空结果');
  return compact.slice(0, 4000);
}

export async function resolve(address, { signal, version }, ctx) {
  void signal;
  void version;
  const query = parseAddress(address);
  try {
    const result = await lookup(query, ctx);
    return { type: OBJECT_TYPE, data: { query, result } };
  } catch (error) {
    throw Object.assign(
      new Error(`读取失败：${messageOf(error)}`),
      { code: 'OBJECT_UNAVAILABLE' }
    );
  }
}

export const engine = {
  id: 'gateway.search:talkhao-ca527cd7',
  group: 'gateway.search',
  name: 'talkhao-ca527cd7',
  displayName: 'Talkhao 中文词语',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['意见', 'feedback 用中文怎么说', 'pinyin yi jian']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const normalized = normalizeQuery(query);
        const result = await lookup(normalized, ctx);
        return {
          ok: true,
          latencyMs: Date.now() - started,
          results: [
            {
              ref: makeRef(normalized),
              text: inlineText(result)
            }
          ]
        };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: {
            kind: 'api',
            message: messageOf(error)
          }
        };
      }
    }
  }
};
