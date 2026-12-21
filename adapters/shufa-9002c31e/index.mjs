const ADAPTER = 'shufa-9002c31e';
const MAX_OFFSET = 6000;
const PAGE = { dictionary: 20, topic: 12, exam: 20 };
const MODES = new Set(['standard', 'contains', 'pinyin', 'zhuyin']);
const EXAMS = new Set(['hsk2', 'hsk3', 'tocfl']);
const HAN = /^\p{Script=Han}$/u;

const SOURCE = {
  word: 'shufa_9002c31e_lookup_word',
  character: 'shufa_9002c31e_lookup_character',
  dictionary: 'shufa_9002c31e_search_dictionary',
  vocabulary: 'shufa_9002c31e_search_vocabulary',
  exam: 'shufa_9002c31e_get_exam_vocabulary'
};

const FORM_KEYS = ['simplified', 'word', 'headword', 'written', 'form', 'hanzi', 'character', 'traditional', 'term', 'text', 'title', 'name'];
const LIST_KEYS = ['results', 'items', 'entries', 'words', 'vocabulary', 'records', 'data'];
const SINGLE_KEYS = ['word', 'entry', 'character', 'result', 'item', 'data'];

function fail(code, message) {
  throw Object.assign(new Error(message), { code });
}

function invalid(message) {
  fail('OBJECT_INVALID_REF', message);
}

function notFound(message) {
  fail('OBJECT_NOT_FOUND', message);
}

function oneLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function asObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
}

function textOf(result) {
  if (!Array.isArray(result?.content)) return '';
  return result.content
    .filter((block) => block && block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('\n');
}

function errorCode(message, fallback) {
  return /auth|unauthor|forbidden|401|403/i.test(message) ? 'OBJECT_AUTH_REQUIRED' : fallback;
}

async function call(ctx, source, args, fallback = 'OBJECT_UNAVAILABLE') {
  let result;
  try {
    result = await ctx.mcp.call(source, args);
  } catch (error) {
    const message = oneLine(error?.message) || '上游调用失败';
    fail(errorCode(message, fallback), message);
  }
  if (result?.isError) {
    const message = oneLine(textOf(result)) || '上游工具返回错误';
    fail(errorCode(message, fallback), message);
  }
  if (result?.structuredContent && typeof result.structuredContent === 'object') {
    return result.structuredContent;
  }
  const raw = textOf(result).trim();
  if (!raw) fail('OBJECT_UNAVAILABLE', '上游返回空结果');
  try {
    return JSON.parse(raw);
  } catch {
    fail('OBJECT_UNAVAILABLE', '上游返回了无法解析的内容');
  }
}

function flatText(value) {
  if (typeof value === 'string') return value.trim();
  if (Array.isArray(value)) return value.map(flatText).filter(Boolean).join(' / ');
  if (value && typeof value === 'object') {
    return flatText(value.text ?? value.value ?? value.pinyin ?? value.syllable ?? value.definition ?? value.meaning);
  }
  return '';
}

function formOf(row) {
  if (typeof row === 'string') return row.trim();
  const object = asObject(row);
  if (!object) return '';
  for (const key of FORM_KEYS) {
    const value = object[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

function summaryOf(row, fallback = '') {
  if (typeof row === 'string') return oneLine(row);
  const object = asObject(row);
  if (!object) return oneLine(fallback);
  const reading = flatText(object.pinyin ?? object.readings ?? object.reading ?? object.zhuyin);
  const meaning = flatText(object.definition ?? object.definitions ?? object.meaning ?? object.english ?? object.russian ?? object.gloss ?? object.description);
  return oneLine([reading, meaning].filter(Boolean).join(' · ')) || oneLine(fallback) || formOf(object);
}

function listFrom(value, keys = LIST_KEYS) {
  if (Array.isArray(value)) return value;
  const object = asObject(value);
  if (!object) return [];
  for (const key of keys) {
    const hit = object[key];
    if (Array.isArray(hit)) return hit;
    if (asObject(hit)) {
      for (const nested of [...keys, 'items', 'results', 'entries', 'records']) {
        if (Array.isArray(hit[nested])) return hit[nested];
      }
    }
  }
  return [];
}

function unwrapSingle(value) {
  let current = value;
  for (let depth = 0; depth < 3; depth += 1) {
    if (Array.isArray(current)) {
      current = current[0];
      continue;
    }
    const object = asObject(current);
    if (!object) return {};
    const key = SINGLE_KEYS.find((name) => object[name] !== undefined && object[name] !== null);
    if (!key) return object;
    const next = object[key];
    if (typeof next === 'string') return object;
    current = next;
  }
  return asObject(current) ?? {};
}

function wordRef(form) {
  return `${ADAPTER}@word=${encodeURIComponent(form)}`;
}

function characterRef(character) {
  return `${ADAPTER}@character=${encodeURIComponent(character)}`;
}

function withLinks(type, data, links) {
  const result = { type, data };
  if (Object.keys(links).length) result.links = links;
  return result;
}

function toWordItems(rows) {
  const seen = new Set();
  const items = [];
  for (const row of rows) {
    const form = formOf(row);
    if (!form || seen.has(form)) continue;
    seen.add(form);
    items.push({ ref: wordRef(form), text: oneLine(summaryOf(row, form)) });
  }
  return items;
}

function characterLinks(form) {
  const links = {};
  const characters = [...new Set(Array.from(form).filter((character) => HAN.test(character)))];
  for (const character of characters) {
    links[`character:${character}`] = {
      ref: characterRef(character),
      text: `汉字 ${character}`
    };
  }
  return links;
}

function relatedWordLinks(entry, self) {
  const links = {};
  const seen = new Set();
  const keys = ['relatedWords', 'relatedVocabulary', 'vocabulary', 'words', 'compounds'];
  for (const row of listFrom(entry, keys)) {
    const form = formOf(row);
    if (!form || form === self || seen.has(form)) continue;
    seen.add(form);
    links[`word:${form}`] = { ref: wordRef(form), text: summaryOf(row, form) };
    if (seen.size >= 24) break;
  }
  return links;
}

function parseOffset(raw) {
  if (raw === null || raw === '') return 0;
  if (!/^\d+$/.test(raw)) invalid('offset 必须是非负整数');
  const offset = Number(raw);
  if (offset > MAX_OFFSET) invalid('offset 超过上限 6000');
  return offset;
}

function parsePositiveInt(raw, label) {
  if (!/^[1-9]\d*$/.test(raw ?? '')) invalid(`${label} 必须是正整数`);
  return Number(raw);
}

function collectionRef(type, params) {
  const chunks = [`${type}=${encodeURIComponent(params[type])}`];
  for (const [key, value] of Object.entries(params)) {
    if (key === type || value === undefined || value === null || value === '') continue;
    chunks.push(`${key}=${encodeURIComponent(value)}`);
  }
  return `${ADAPTER}@${chunks.join('&')}`;
}

function collection(type, rows, base, limit, offset) {
  const links = {};
  if (offset > 0) {
    links.prev = { ref: collectionRef(type, { ...base, offset: Math.max(0, offset - limit) }) };
  }
  if (rows.length === limit && offset + limit <= MAX_OFFSET) {
    links.next = { ref: collectionRef(type, { ...base, offset: offset + limit }) };
  }
  return withLinks(type, { items: toWordItems(rows) }, links);
}

async function resolveWord(params, ctx) {
  const form = (params.get('word') ?? '').trim();
  if (!form) invalid('缺少 word');
  const data = await call(ctx, SOURCE.word, { word: form }, 'OBJECT_NOT_FOUND');
  const entry = unwrapSingle(data);
  if (!Object.keys(entry).length) notFound(`未找到词语：${form}`);
  const display = formOf(entry) || form;
  return withLinks('word', entry, characterLinks(display));
}

async function resolveCharacter(params, ctx) {
  const character = (params.get('character') ?? '').trim();
  if (!character || Array.from(character).length !== 1) invalid('character 必须恰好是一个字符');
  const data = await call(ctx, SOURCE.character, { character }, 'OBJECT_NOT_FOUND');
  const entry = unwrapSingle(data);
  if (!Object.keys(entry).length) notFound(`未找到汉字：${character}`);
  return withLinks('character', entry, relatedWordLinks(entry, character));
}

async function resolveDictionary(params, ctx) {
  const query = (params.get('dictionary') ?? '').trim();
  if (!query) invalid('缺少检索词');
  const mode = (params.get('mode') ?? 'standard').trim() || 'standard';
  if (!MODES.has(mode)) invalid('mode 必须是 standard、contains、pinyin 或 zhuyin');
  const offset = parseOffset(params.get('offset'));
  const limit = PAGE.dictionary;
  const data = await call(ctx, SOURCE.dictionary, { query, mode, limit, offset });
  const base = { dictionary: query, mode: mode === 'standard' ? undefined : mode };
  return collection('dictionary', listFrom(data), base, limit, offset);
}

async function resolveTopic(params, ctx) {
  const topic = (params.get('topic') ?? '').trim();
  if (!topic) invalid('缺少 topic');
  const curriculum = (params.get('curriculum') ?? '').trim();
  const levelRaw = params.get('level');
  const level = levelRaw ? parsePositiveInt(levelRaw, 'level') : undefined;
  const offset = parseOffset(params.get('offset'));
  const limit = PAGE.topic;
  const args = { topic, limit, offset };
  if (curriculum) args.curriculum = curriculum;
  if (level !== undefined) args.level = level;
  const data = await call(ctx, SOURCE.vocabulary, args);
  const base = { topic, curriculum: curriculum || undefined, level };
  return collection('topic', listFrom(data), base, limit, offset);
}

async function resolveExam(params, ctx) {
  const exam = (params.get('exam') ?? '').trim();
  if (!EXAMS.has(exam)) invalid('exam 必须是 hsk2、hsk3 或 tocfl');
  const level = parsePositiveInt(params.get('level'), 'level');
  const offset = parseOffset(params.get('offset'));
  const limit = PAGE.exam;
  const data = await call(ctx, SOURCE.exam, { exam, level, limit, offset });
  return collection('exam', listFrom(data), { exam, level }, limit, offset);
}

const RESOLVERS = {
  word: resolveWord,
  character: resolveCharacter,
  dictionary: resolveDictionary,
  topic: resolveTopic,
  exam: resolveExam
};

export async function resolve(address, _options, ctx) {
  const raw = String(address ?? '');
  const separator = raw.indexOf('=');
  if (separator <= 0) invalid('地址格式应为 类型=值');
  const type = raw.slice(0, separator);
  const resolver = RESOLVERS[type];
  if (!resolver) invalid(`未知对象类型：${type}`);
  return resolver(new URLSearchParams(raw), ctx);
}

export const engine = {
  id: 'gateway.search:shufa-9002c31e',
  group: 'gateway.search',
  name: 'shufa-9002c31e',
  displayName: 'Shufa 中文词典',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: ['学习', 'xuexi', 'to study']
  }],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const text = oneLine(query);
        if (!text) {
          return { ok: false, latencyMs: Date.now() - started, error: { kind: 'api', message: '查询不能为空' } };
        }
        const recall = Number(options?.recallLimit);
        const limit = Math.min(40, Math.max(1, Number.isFinite(recall) && recall > 0 ? Math.floor(recall) : 10));
        const data = await call(ctx, SOURCE.dictionary, { query: text, mode: 'standard', limit, offset: 0 });
        const results = toWordItems(listFrom(data)).slice(0, limit);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: oneLine(error?.message) || '上游检索失败' }
        };
      }
    }
  }
};
