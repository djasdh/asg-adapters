const ADAPTER_ID = 'soluble-s-podcast-de-journalisme-de-4cc5189a';
const TOOL_NAME = 'search_solutions_concretes';
const REF_PATTERN = /^podcast=([^/]+)\/([1-9]\d*)$/;
const LIST_KEYS = ['results', 'episodes', 'items', 'solutions', 'hits', 'data', 'cards'];

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function readText(result) {
  if (!result || !Array.isArray(result.content)) return '';
  return result.content
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
}

function upstreamMessage(result) {
  const text = readText(result).replace(/\s+/g, ' ');
  return text ? text.slice(0, 200) : '上游搜索工具返回错误';
}

function parseJsonText(text) {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  const body = (fenced ? fenced[1] : text).trim();
  if (!body.startsWith('{') && !body.startsWith('[')) return undefined;
  try {
    return JSON.parse(body);
  } catch {
    return undefined;
  }
}

function findCards(value, depth = 0) {
  if (depth > 4 || value == null) return [];
  if (Array.isArray(value)) return value.filter(isRecord);
  if (typeof value !== 'object') return [];
  for (const key of LIST_KEYS) {
    const found = findCards(value[key], depth + 1);
    if (found.length) return found;
  }
  for (const child of Object.values(value)) {
    if (!Array.isArray(child)) continue;
    const found = findCards(child, depth + 1);
    if (found.length) return found;
  }
  return [];
}

function firstUrl(text) {
  const match = /https?:\/\/[^\s)\]>"']+/.exec(text);
  return match ? match[0] : '';
}

function stripMarkdown(text) {
  return text
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[*_`>#]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function cardFromBlock(block) {
  const lines = block.split('\n');
  const heading = /^#{1,4}\s+(.+)$/.exec(lines[0].trim());
  const text = stripMarkdown(block);
  if (!text && !firstUrl(block)) return null;
  return {
    title: heading ? heading[1].trim() : '',
    url: firstUrl(block),
    text
  };
}

function parseMarkdown(text) {
  if (!text) return [];
  const parts = text
    .split(/\n(?=#{1,4}\s)|\n\s*(?:---|\*\*\*)\s*\n/)
    .map((part) => part.trim())
    .filter((part) => part && (/#{1,4}\s/.test(part) || /https?:\/\//.test(part)));
  const cards = parts.map(cardFromBlock).filter(Boolean);
  if (cards.length) return cards;
  return [{ title: '', url: firstUrl(text), text: stripMarkdown(text) }];
}

function cardsFromResult(result) {
  const candidates = [];
  if (result && result.structuredContent) candidates.push(findCards(result.structuredContent));
  const text = readText(result);
  const parsed = parseJsonText(text);
  candidates.push(parsed === undefined ? parseMarkdown(text) : findCards(parsed));
  return candidates.find((list) => list.length > 0) || [];
}

async function searchCards(query, ctx) {
  let result;
  try {
    result = await ctx.mcp.call(TOOL_NAME, { query });
  } catch (error) {
    throw fail('OBJECT_UPSTREAM_ERROR', error?.message || '上游搜索调用失败');
  }
  if (result?.isError) throw fail('OBJECT_UPSTREAM_ERROR', upstreamMessage(result));
  const cards = cardsFromResult(result);
  if (!cards.length) throw fail('OBJECT_UPSTREAM_ERROR', '上游未返回可识别的播客结果');
  return cards;
}

function addString(raw, out) {
  const text = raw.replace(/\s+/g, ' ').trim();
  if (text && !out.includes(text)) out.push(text);
}

function collectStrings(value, out, depth) {
  if (depth > 3) return;
  if (typeof value === 'string') {
    addString(value, out);
    return;
  }
  if (!value || typeof value !== 'object') return;
  for (const child of Object.values(value)) collectStrings(child, out, depth + 1);
}

function cardText(card) {
  const parts = [];
  collectStrings(card, parts, 0);
  return parts.join(' · ').slice(0, 4000);
}

function parseAddress(address) {
  const match = REF_PATTERN.exec(address);
  if (!match) throw fail('OBJECT_INVALID_REF', '播客地址应为 podcast=<关键词>/<序号>');
  let query;
  try {
    query = decodeURIComponent(match[1]).trim();
  } catch {
    throw fail('OBJECT_INVALID_REF', '播客地址中的关键词编码无效');
  }
  if (!query) throw fail('OBJECT_INVALID_REF', '播客地址中的关键词不能为空');
  return { query, rank: Number(match[2]) };
}

export async function resolve(address, options, ctx) {
  const { query, rank } = parseAddress(address);
  const cards = await searchCards(query, ctx);
  const card = cards[rank - 1];
  if (!card) throw fail('OBJECT_NOT_FOUND', '该关键词下没有对应序号的播客');
  return { type: 'podcast', data: card };
}

function pickLimit(recallLimit, total) {
  const n = Number(recallLimit);
  if (!Number.isFinite(n) || n <= 0) return total;
  return Math.min(total, Math.floor(n));
}

export const engine = {
  id: `gateway.search:${ADAPTER_ID}`,
  group: 'gateway.search',
  name: 'soluble',
  displayName: 'Soluble(s) 播客',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['climat', 'biodiversité', 'violences scolaires']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const q = String(query ?? '').trim();
        if (!q) throw new Error('搜索关键词不能为空');
        const cards = await searchCards(q, ctx);
        const limit = pickLimit(options?.recallLimit, cards.length);
        const results = cards.slice(0, limit).map((card, index) => ({
          ref: `${ADAPTER_ID}@podcast=${encodeURIComponent(q)}/${index + 1}`,
          text: cardText(card) || '上游未提供可读文本'
        }));
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: error?.message || '搜索失败' }
        };
      }
    }
  }
};
