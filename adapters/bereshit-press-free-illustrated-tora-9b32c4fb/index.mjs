const ADAPTER_ID = 'bereshit-press-free-illustrated-tora-9b32c4fb';
const ENGINE_NAME = ADAPTER_ID;
const BOOK_RE = /^book=([A-Za-z0-9][A-Za-z0-9._-]*)$/;
const ILLUSTRATION_RE = /^illustration=([A-Za-z0-9][A-Za-z0-9._-]*)\/([1-9]\d*):([1-9]\d*)\/([1-9]\d*)$/;
const SAFE_BOOK_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function textOrEmpty(value) {
  return typeof value === 'string' ? value : '';
}

function stringOrNull(value) {
  return typeof value === 'string' ? value : null;
}

function stringList(value) {
  return Array.isArray(value) ? value.filter((item) => typeof item === 'string') : [];
}

function resultText(result) {
  if (!result || !Array.isArray(result.content)) return '';
  return result.content
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n');
}

function upstreamMessage(result) {
  const text = resultText(result).trim();
  return text || '上游 MCP 工具返回错误';
}

function parseJsonText(text) {
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('上游返回内容不是有效 JSON');
  }
}

function structuredContent(result) {
  if (!result) return null;
  const value = result.structuredContent;
  if (!value) return null;
  if (typeof value !== 'object') return null;
  return value;
}

function parsePayload(result) {
  if (result?.isError) throw new Error(upstreamMessage(result));
  const structured = structuredContent(result);
  if (structured) return structured;
  return parseJsonText(resultText(result));
}

function normalizeAvailability(value) {
  const source = value && typeof value === 'object' ? value : {};
  return {
    text: source.text === true,
    elucidation: source.elucidation === true,
    illustrations: source.illustrations === true
  };
}

function normalizeBook(meta) {
  return {
    id: textOrEmpty(meta.id),
    en: textOrEmpty(meta.en),
    he: textOrEmpty(meta.he),
    author: textOrEmpty(meta.author),
    category: textOrEmpty(meta.category),
    cats: stringList(meta.cats),
    era: textOrEmpty(meta.era),
    url: textOrEmpty(meta.url),
    availability: normalizeAvailability(meta.availability),
    attribution: stringList(meta.attribution)
  };
}

function normalizeCases(item) {
  if (Array.isArray(item.cases)) return stringList(item.cases);
  if (typeof item.case === 'string') return [item.case];
  return [];
}

function normalizeIllustration(bookId, key, ordinal, item) {
  return {
    book_id: bookId,
    key,
    ordinal,
    case: stringOrNull(item.case),
    cases: normalizeCases(item),
    img: textOrEmpty(item.img),
    thumb: textOrEmpty(item.thumb),
    cap_en: textOrEmpty(item.cap_en),
    cap_he: textOrEmpty(item.cap_he)
  };
}

function throwBookError(bookId, result) {
  const message = upstreamMessage(result);
  if (/not part of the open library/i.test(message)) {
    throw fail('OBJECT_NOT_FOUND', `开放书库中不提供书籍 ${bookId}`);
  }
  throw new Error(`读取书籍失败：${message}`);
}

function throwIllustrationError(result) {
  const message = upstreamMessage(result);
  if (/not part of the open library/i.test(message)) throw fail('OBJECT_NOT_FOUND', message);
  if (/^no illustrations/i.test(message)) throw fail('OBJECT_NOT_FOUND', message);
  throw new Error(`读取插图失败：${message}`);
}

function parseIllustrationPayload(result) {
  if (result?.isError) throwIllustrationError(result);
  const structured = structuredContent(result);
  if (structured) return structured;
  const text = resultText(result).trim();
  if (/^no illustrations/i.test(text)) throw fail('OBJECT_NOT_FOUND', text);
  return parseJsonText(text);
}

async function resolveBook(address, ctx) {
  const match = BOOK_RE.exec(address);
  if (!match) throw fail('OBJECT_INVALID_REF', '无效的书籍地址');
  const bookId = match[1];
  const result = await ctx.mcp.call('bereshit_lookup_book', { book_id: bookId });
  if (result?.isError) throwBookError(bookId, result);
  const meta = parsePayload(result);
  if (!meta || meta.id !== bookId) throw fail('OBJECT_NOT_FOUND', `开放书库中未找到书籍 ${bookId}`);
  return { type: 'book', data: normalizeBook(meta) };
}

async function resolveIllustration(address, ctx) {
  const match = ILLUSTRATION_RE.exec(address);
  if (!match) throw fail('OBJECT_INVALID_REF', '无效的插图地址');
  const bookId = match[1];
  const key = `${match[2]}:${match[3]}`;
  const ordinal = Number(match[4]);
  const result = await ctx.mcp.call('bereshit_get_illustrations', { book_id: bookId, unit: key });
  const payload = parseIllustrationPayload(result);
  const rows = Array.isArray(payload?.illustrations) ? payload.illustrations : [];
  const matches = rows.filter((item) => item && item.key === key);
  const item = matches[ordinal - 1];
  if (!item) throw fail('OBJECT_NOT_FOUND', `书籍 ${bookId} 的插图 ${key} 第 ${ordinal} 项不存在`);
  return {
    type: 'illustration',
    data: normalizeIllustration(bookId, key, ordinal, item),
    links: {
      book: {
        ref: `${ADAPTER_ID}@book=${bookId}`,
        text: `书籍 ${bookId}`
      }
    }
  };
}

export async function resolve(address, options, ctx) {
  if (typeof address !== 'string') throw fail('OBJECT_INVALID_REF', '对象地址必须是字符串');
  if (address.startsWith('book=')) return resolveBook(address, ctx);
  if (address.startsWith('illustration=')) return resolveIllustration(address, ctx);
  throw fail('OBJECT_INVALID_REF', '未知的对象地址');
}

function isSafeBookId(id) {
  return typeof id === 'string' && SAFE_BOOK_ID_RE.test(id);
}

function formatBookLine(row) {
  const head = [row.en, row.he, row.author, row.category].map(textOrEmpty).filter(Boolean).join(' | ');
  const url = textOrEmpty(row.url);
  const line = [head, url].filter(Boolean).join(' | ') || textOrEmpty(row.id);
  return line.replace(/\s+/g, ' ').trim();
}

function toSearchResult(row) {
  if (!row || !isSafeBookId(row.id)) return null;
  return {
    ref: `${ADAPTER_ID}@book=${row.id}`,
    text: formatBookLine(row)
  };
}

function resultRows(payload) {
  if (!payload) return [];
  if (!Array.isArray(payload.results)) return [];
  return payload.results;
}

function resolveLimit(options) {
  if (!options) return 10;
  const requested = Number(options.recallLimit);
  if (!Number.isFinite(requested)) return 10;
  if (requested < 1) return 10;
  return Math.min(Math.floor(requested), 50);
}

function errorMessage(error) {
  if (error && typeof error.message === 'string' && error.message) return error.message;
  return String(error);
}

export const engine = {
  id: `gateway.search:${ENGINE_NAME}`,
  group: 'gateway.search',
  name: ENGINE_NAME,
  displayName: 'Bereshit Press 免费插图妥拉图书馆',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['mishnah berakhot', 'genesis', 'Torah']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const q = String(query ?? '').trim();
        if (!q) throw new Error('搜索关键词不能为空');
        const limit = resolveLimit(options);
        const result = await ctx.mcp.call('bereshit_search_library', { query: q, limit });
        const rows = resultRows(parsePayload(result));
        const results = rows.map(toSearchResult).filter(Boolean).slice(0, limit);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: errorMessage(error) }
        };
      }
    }
  }
};
