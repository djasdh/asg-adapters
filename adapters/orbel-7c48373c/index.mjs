const ADAPTER_ID = 'orbel-7c48373c';
const SEARCH_TOOL = 'search_questions';
const ANSWER_TOOL = 'get_answer';

const JURISDICTIONS = {
  brunei: 'Brunei',
  'brunei darussalam': 'Brunei',
  cambodia: 'Cambodia',
  indonesia: 'Indonesia',
  indonesian: 'Indonesia',
  laos: 'Laos',
  lao: 'Laos',
  malaysia: 'Malaysia',
  myanmar: 'Myanmar',
  burma: 'Myanmar',
  philippines: 'Philippines',
  philippine: 'Philippines',
  singapore: 'Singapore',
  thailand: 'Thailand',
  thai: 'Thailand',
  vietnam: 'Vietnam',
  'viet nam': 'Vietnam',
  'timor-leste': 'Timor-Leste',
  'timor leste': 'Timor-Leste',
  'east timor': 'Timor-Leste'
};

function invalidRef() {
  return Object.assign(new Error('未知的答案地址'), { code: 'OBJECT_INVALID_REF' });
}

function invalidQuery() {
  return Object.assign(
    new Error('请在问题中写明东南亚司法辖区，例如 “Myanmar: ...”。'),
    { code: 'QUERY_INVALID' }
  );
}

function oneLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function decodePart(value) {
  try {
    const decoded = decodeURIComponent(value);
    if (!decoded) throw new Error('empty');
    return decoded;
  } catch {
    throw invalidRef();
  }
}

function parseAddress(address) {
  if (typeof address !== 'string') throw invalidRef();
  const queryRef = /^q:([^/]+)\/(.+)$/.exec(address);
  if (queryRef) {
    return {
      kind: 'q',
      jurisdiction: decodePart(queryRef[1]),
      question: decodePart(queryRef[2])
    };
  }
  const idRef = /^id:(.+)$/.exec(address);
  if (idRef) return { kind: 'id', id: decodePart(idRef[1]) };
  throw invalidRef();
}

function lookupJurisdiction(value) {
  const key = String(value ?? '').trim().toLowerCase();
  return Object.prototype.hasOwnProperty.call(JURISDICTIONS, key)
    ? JURISDICTIONS[key]
    : undefined;
}

function detectJurisdiction(text) {
  const lower = String(text ?? '').toLowerCase();
  for (const [alias, canonical] of Object.entries(JURISDICTIONS)) {
    if (new RegExp(`(^|[^a-z])${alias}(?=$|[^a-z])`, 'i').test(lower)) return canonical;
  }
  return undefined;
}

function splitQuery(raw) {
  const query = String(raw ?? '').trim();
  if (!query) throw invalidQuery();
  const explicit = /^([^:：]{2,40})[:：]\s*(.+)$/.exec(query);
  const named = explicit ? lookupJurisdiction(explicit[1]) : undefined;
  const jurisdiction = named ?? detectJurisdiction(query);
  const question = named ? explicit[2].trim() : query;
  if (!jurisdiction || question.length < 3) throw invalidQuery();
  return { question, jurisdiction };
}

function contentText(result) {
  const blocks = Array.isArray(result?.content) ? result.content : [];
  return blocks
    .filter((block) => block && block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('\n')
    .trim();
}

function readResult(result, label) {
  if (!result || result.isError) {
    const detail = contentText(result) || '上游 MCP 工具返回错误';
    throw new Error(`${label}：${detail}`);
  }
  if (result.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }
  const text = contentText(result);
  if (!text) throw new Error(`${label}：上游返回空响应`);
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

function listFrom(payload) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') return [];
  for (const key of ['results', 'answers', 'questions', 'items', 'matches', 'hits', 'data']) {
    const value = payload[key];
    if (Array.isArray(value)) return value;
  }
  return [];
}

function fieldValue(object, keys) {
  if (!object || typeof object !== 'object') return undefined;
  for (const key of keys) {
    const value = object[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (typeof value === 'number' && Number.isFinite(value)) return value;
  }
  return undefined;
}

function answerId(item) {
  const value = fieldValue(item, ['id', 'answer_id', 'answerId', 'slug', 'question_id']);
  return value === undefined ? undefined : String(value);
}

async function findAnswer(target, ctx) {
  const response = await ctx.mcp.call(SEARCH_TOOL, {
    question: target.question,
    jurisdiction: target.jurisdiction
  });
  const payload = readResult(response, '检索答案失败');
  for (const item of listFrom(payload)) {
    const id = answerId(item);
    if (id !== undefined) return { kind: 'id', id };
  }
  throw Object.assign(new Error('没有找到与问题匹配的答案'), { code: 'OBJECT_NOT_FOUND' });
}

export async function resolve(address, _options, ctx) {
  let target = parseAddress(address);
  if (target.kind === 'q') target = await findAnswer(target, ctx);
  const response = await ctx.mcp.call(ANSWER_TOOL, { id: target.id });
  const data = readResult(response, '读取答案失败');
  if (!data || typeof data !== 'object' || Array.isArray(data) || Object.keys(data).length === 0) {
    throw new Error('读取答案失败：上游返回的对象格式无效');
  }
  return { type: 'answer', data };
}

function resultRef(item, jurisdiction, question) {
  const id = answerId(item);
  if (id !== undefined) return `id:${encodeURIComponent(id)}`;
  const itemQuestion = fieldValue(item, ['question', 'query', 'title', 'prompt']);
  const itemJurisdiction = fieldValue(item, ['jurisdiction', 'country']);
  const q = typeof itemQuestion === 'string' ? itemQuestion : question;
  const j = typeof itemJurisdiction === 'string' ? itemJurisdiction : jurisdiction;
  return `q:${encodeURIComponent(j)}/${encodeURIComponent(q)}`;
}

function resultText(item, question, jurisdiction) {
  const values = [
    fieldValue(item, ['question', 'query', 'title', 'prompt']),
    fieldValue(item, ['jurisdiction', 'country']),
    fieldValue(item, ['summary', 'snippet', 'excerpt', 'description', 'answer', 'text'])
  ];
  const parts = values
    .filter((value) => typeof value === 'string' && value.trim())
    .map(oneLine);
  if (parts.length === 0) parts.push(oneLine(question), oneLine(jurisdiction));
  return Array.from(new Set(parts)).join(' — ');
}

function collectResults(items, question, jurisdiction, limit) {
  const seen = new Set();
  const results = [];
  for (const item of items) {
    const ref = `${ADAPTER_ID}@${resultRef(item, jurisdiction, question)}`;
    if (seen.has(ref)) continue;
    seen.add(ref);
    results.push({ ref, text: resultText(item, question, jurisdiction) });
    if (results.length >= limit) break;
  }
  return results;
}

function limitOf(options) {
  const value = options && options.recallLimit;
  return Number.isInteger(value) && value > 0 ? value : 10;
}

function searchError(error) {
  const message = oneLine(error && error.message ? error.message : '搜索失败');
  const kind = error && error.code === 'QUERY_INVALID' ? 'input' : 'api';
  return { kind, message };
}

export const engine = {
  id: 'gateway.search:orbel-7c48373c',
  group: 'gateway.search',
  name: 'orbel',
  displayName: 'ORBEL 东南亚投资法问答',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: [
        'Myanmar: What approvals might a foreign investor need to set up a manufacturing company?',
        'Indonesia: What are the foreign ownership rules for a trading company?'
      ]
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const { question, jurisdiction } = splitQuery(query);
        const response = await ctx.mcp.call(SEARCH_TOOL, { question, jurisdiction });
        const payload = readResult(response, '搜索失败');
        const results = collectResults(
          listFrom(payload),
          question,
          jurisdiction,
          limitOf(options)
        );
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: searchError(error)
        };
      }
    }
  }
};
