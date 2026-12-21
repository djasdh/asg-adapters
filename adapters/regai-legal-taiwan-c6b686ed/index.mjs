const PREFIX = 'regai-legal-taiwan-c6b686ed';
const ADDRESS_RE = /^(law|decision|regulation)=(.+)$/;
const AUTH_RE = /MCP Pro|upgrade|訂閱|Free plan|unauthorized|authentication|api key|授權/i;
const UPGRADE_RE = /MCP Pro|upgrade|Free plan|請升級|升級.{0,12}(?:方案|帳戶|套餐)|訂閱.{0,8}(?:方案|Pro)/i;
const NOT_FOUND_RE = /not found|找不到|查無|不存在|no such/i;
const TITLE_KEYS = ['official_name', 'law_name', 'name', 'title', 'text'];
const ARRAY_KEYS = ['results', 'laws', 'titles', 'items', 'names', 'official_names'];

function coded(code, message) {
  return Object.assign(new Error(message), { code });
}

function textOf(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  return content
    .filter((item) => item?.type === 'text' && typeof item.text === 'string')
    .map((item) => item.text)
    .join('\n')
    .trim();
}

function decodeValue(raw) {
  if (!raw.includes('%')) return raw;
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function makeRef(type, value) {
  return `${PREFIX}@${type}=${encodeURIComponent(value)}`;
}

async function callTool(ctx, tool, args) {
  const result = await ctx.mcp.call(tool, args);
  if (!result) throw new Error('上游沒有回應');
  if (!result.isError) return result;

  const message = textOf(result) || '上游工具回傳錯誤';
  if (AUTH_RE.test(message)) throw coded('OBJECT_AUTH_REQUIRED', message);
  if (NOT_FOUND_RE.test(message)) throw coded('OBJECT_NOT_FOUND', message);
  throw new Error(message);
}

function dataFor(field, value, result) {
  const text = textOf(result);
  const structured = result.structuredContent;
  if (!text && (structured === undefined || structured === null)) {
    throw new Error('上游沒有回傳內容');
  }
  const data = { [field]: value };
  if (structured !== undefined && structured !== null) data.result = structured;
  if (text) data.content = text;
  return data;
}

async function resolveLaw(lawName, ctx) {
  const result = await callTool(ctx, 'get_law_details', { law_name: lawName });
  return { type: 'law', data: dataFor('law_name', lawName, result) };
}

async function resolveDecision(jid, ctx) {
  const result = await callTool(ctx, 'get_decision_details', { jid });
  return { type: 'decision', data: dataFor('jid', jid, result) };
}

function regulationArgs(identifier) {
  return /字第.*號$/.test(identifier)
    ? { document_number: identifier }
    : { id: identifier };
}

async function resolveRegulation(identifier, ctx) {
  const result = await callTool(ctx, 'get_domain_document', regulationArgs(identifier));
  const text = textOf(result);
  if (UPGRADE_RE.test(text)) throw coded('OBJECT_AUTH_REQUIRED', text);
  return { type: 'regulation', data: dataFor('identifier', identifier, result) };
}

export async function resolve(address, _options, ctx) {
  const match = ADDRESS_RE.exec(String(address ?? ''));
  if (!match) throw coded('OBJECT_INVALID_REF', '未知地址');

  const type = match[1];
  const value = decodeValue(match[2]).trim();
  if (!value) throw coded('OBJECT_INVALID_REF', '地址識別碼為空');

  if (type === 'law') return resolveLaw(value, ctx);
  if (type === 'decision') return resolveDecision(value, ctx);
  return resolveRegulation(value, ctx);
}

function pickTitle(item) {
  if (typeof item === 'string') return item.trim();
  if (!item || typeof item !== 'object') return '';
  for (const key of TITLE_KEYS) {
    if (typeof item[key] === 'string' && item[key].trim()) return item[key].trim();
  }
  return '';
}

function titleArray(structured) {
  if (Array.isArray(structured)) return structured;
  if (!structured || typeof structured !== 'object') return [];
  for (const key of ARRAY_KEYS) {
    if (Array.isArray(structured[key])) return structured[key];
  }
  return [structured];
}

function textTitles(text) {
  const lawName = /法|條例|通則|準則|細則|辦法|規則|規程|綱要|條約|協定/;
  return text
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*(?:[-*•]|\d+[.)、])\s*/, '').trim())
    .filter((line) => line.length >= 2 && line.length <= 80 && lawName.test(line))
    .filter((line) => !/[：:]/.test(line));
}

function extractTitles(result, limit) {
  let items = titleArray(result.structuredContent).map(pickTitle);
  if (!items.some(Boolean)) items = textTitles(textOf(result));

  const seen = new Set();
  const titles = [];
  for (const item of items) {
    const title = item.replace(/^[「『"']+|[」』"']+$/g, '').trim();
    if (!title || seen.has(title)) continue;
    seen.add(title);
    titles.push(title);
    if (titles.length >= limit) break;
  }
  return titles;
}

export const engine = {
  id: 'gateway.search:regai-legal-taiwan-c6b686ed',
  group: 'gateway.search',
  name: 'regai_legal_taiwan',
  displayName: 'RegAI 台灣法律名稱搜尋',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['民法 消滅時效', '個人資料保護']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      const q = String(query ?? '').trim();
      if (!q) {
        return {
          ok: false,
          latencyMs: 0,
          error: { kind: 'invalid', message: '查詢不能為空' }
        };
      }

      try {
        const result = await callTool(ctx, 'search_law_titles', { query: q });
        const rawLimit = Number(options?.recallLimit) || 10;
        const limit = Math.max(1, Math.min(rawLimit, 20));
        const titles = extractTitles(result, limit);
        return {
          ok: true,
          latencyMs: Date.now() - started,
          results: titles.map((title) => ({ ref: makeRef('law', title), text: title }))
        };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: error?.message || '搜尋失敗' }
        };
      }
    }
  }
};
