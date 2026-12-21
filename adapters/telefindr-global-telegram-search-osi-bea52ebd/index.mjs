const ADAPTER = 'telefindr-global-telegram-search-osi-bea52ebd';
const SEARCH_SOURCE = 'telefindr_global_search';
const ENGINE_ID = `gateway.search:${ADAPTER}`;
const LANGS = ['en', 'ru', 'ar', 'es', 'pt', 'fa'];
const LANG_SET = new Set(LANGS);
const RESOLVE_LIMIT = 8;
const MAX_SEARCH_LIMIT = 50;
const TYPE_KEY_RE = /(^|_)(type|kind|category|entity)$/i;
const BOOL_TYPE_KEY_RE = /^(is_?)?(channel|group|supergroup|file)$/i;
const TG_HOSTS = new Set(['t.me', 'telegram.me', 'telegram.dog']);
const TG_RESERVED = new Set([
  'joinchat', 'addstickers', 'share', 'proxy', 'socks', 'iv', 'c',
  'addtheme', 'setlanguage', 'confirmphone', 'login', 'contact', 'bg', 'msg'
]);

function refError(message) {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function isRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function normalizeType(value) {
  const text = String(value || '').toLowerCase();
  if (!text) return null;
  if (/group|supergroup|chat/.test(text)) return 'group';
  if (/channel|broadcast/.test(text)) return 'channel';
  if (/file|document|cloud|drive|mega|terabox/.test(text)) return 'file';
  return null;
}

function isCloudHost(host) {
  return host === 'terabox.com' || host.endsWith('.terabox.com')
    || host === 'drive.google.com' || host === 'docs.google.com'
    || host === 'mega.nz' || host.endsWith('.mega.nz');
}

function cloudUrlFrom(url) {
  const host = url.hostname.toLowerCase();
  if (!isCloudHost(host)) return null;
  url.protocol = 'https:';
  url.hostname = host;
  return url.toString().replace(/\/$/, '');
}

function telegramUsername(url) {
  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  if (!TG_HOSTS.has(host)) return null;
  const parts = url.pathname.split('/').filter(Boolean);
  const name = parts[0] === 's' ? parts[1] : parts[0];
  if (!name || TG_RESERVED.has(name.toLowerCase())) return null;
  if (!/^[A-Za-z][A-Za-z0-9_]{3,31}$/.test(name)) return null;
  return name;
}

function classifyUrl(raw) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  const username = telegramUsername(url);
  if (username) return { username };
  const cloudUrl = cloudUrlFrom(url);
  return cloudUrl ? { cloudUrl } : null;
}

function urlsInText(text) {
  const found = [];
  const pattern = /https?:\/\/[^\s"'<>`]+/gi;
  let match;
  while ((match = pattern.exec(text))) {
    const cleaned = match[0].replace(/[.,;:!?)\]}>]+$/, '');
    const info = classifyUrl(cleaned);
    if (info) found.push(info);
  }
  return found;
}

function collectStrings(value, out = [], depth = 0) {
  if (depth > 6 || value == null) return out;
  if (typeof value === 'string') {
    out.push(value);
    return out;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectStrings(item, out, depth + 1);
    return out;
  }
  if (typeof value === 'object') {
    for (const item of Object.values(value)) collectStrings(item, out, depth + 1);
  }
  return out;
}

function rowUrls(row) {
  const users = new Set();
  const files = new Set();
  for (const text of collectStrings(row)) {
    for (const info of urlsInText(text)) {
      if (info.username) users.add(info.username);
      if (info.cloudUrl) files.add(info.cloudUrl);
    }
  }
  return { users: [...users], files: [...files] };
}

function lineRows(text) {
  return String(text).split(/\r?\n/).map((line) => line.trim())
    .filter(Boolean).map((line) => ({ text: line }));
}

function findObjectArray(value, depth = 0) {
  if (Array.isArray(value)) {
    return value.some(isRecord) ? value : null;
  }
  if (!isRecord(value) || depth >= 5) return null;
  for (const child of Object.values(value)) {
    const found = findObjectArray(child, depth + 1);
    if (found) return found;
  }
  return null;
}

function rowsFrom(payload) {
  if (typeof payload === 'string') return lineRows(payload);
  if (Array.isArray(payload)) {
    const records = payload.filter(isRecord);
    if (records.length) return records;
    const lines = payload.filter((item) => typeof item === 'string').join('\n');
    return lineRows(lines);
  }
  const found = findObjectArray(payload);
  if (found) return found.filter(isRecord);
  if (isRecord(payload) && typeof payload.text === 'string') return lineRows(payload.text);
  return [];
}

function textContent(result) {
  if (!result || !Array.isArray(result.content)) return '';
  return result.content
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text).join('\n').trim();
}

function unfence(text) {
  const match = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(text);
  return match ? match[1] : text;
}

function parsePayload(result) {
  if (!result) throw new Error('上游未返回结果');
  if (result.isError) throw new Error(textContent(result) || '上游搜索失败');
  const structured = result.structuredContent;
  if (structured && typeof structured === 'object') return structured;
  const text = textContent(result);
  if (!text) throw new Error('上游返回空响应');
  try {
    return JSON.parse(unfence(text));
  } catch {
    return { text };
  }
}

async function fetchRows(query, lang, limit, ctx) {
  const response = await ctx.mcp.call(SEARCH_SOURCE, { query, lang, limit });
  return rowsFrom(parsePayload(response));
}

function explicitType(row) {
  for (const [key, value] of Object.entries(row)) {
    if (value === true && BOOL_TYPE_KEY_RE.test(key)) {
      return normalizeType(key.replace(/^is_?/i, ''));
    }
    if (typeof value === 'string' && TYPE_KEY_RE.test(key)) {
      const type = normalizeType(value);
      if (type) return type;
    }
  }
  return null;
}

function typeFromLine(text) {
  const isGroup = /\b(supergroup|group|chat)\b/i.test(text);
  const isChannel = /\bchannel\b/i.test(text);
  if (isGroup === isChannel) return null;
  return isGroup ? 'group' : 'channel';
}

function isLineRow(row) {
  const keys = Object.keys(row);
  return keys.length === 1 && keys[0] === 'text' && typeof row.text === 'string';
}

function rowType(row) {
  const declared = explicitType(row);
  if (declared) return declared;
  const urls = rowUrls(row);
  if (urls.files.length) return 'file';
  return isLineRow(row) ? typeFromLine(row.text) : null;
}

function formatRef(type, id) {
  const value = type === 'file' ? encodeURIComponent(id) : id;
  return `${ADAPTER}@${type}=${value}`;
}

function toCandidate(row) {
  const type = rowType(row);
  if (!type) return null;
  const urls = rowUrls(row);
  const id = type === 'file' ? urls.files[0] : urls.users[0];
  if (!id) return null;
  return { type, id, ref: formatRef(type, id) };
}

function summarize(row) {
  const strings = collectStrings(row)
    .map((text) => text.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const plain = strings.filter((text) => !/^https?:\/\//i.test(text));
  const unique = [...new Set(plain.length ? plain : strings)];
  return (unique.join(' · ') || '（无文本）').slice(0, 400);
}

function toResults(rows, limit) {
  const results = [];
  const seen = new Set();
  for (const row of rows) {
    const candidate = toCandidate(row);
    if (!candidate || seen.has(candidate.ref)) continue;
    seen.add(candidate.ref);
    results.push({ ref: candidate.ref, text: summarize(row) });
    if (results.length >= limit) break;
  }
  return results;
}

function normalizeLimit(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 8;
  return Math.min(MAX_SEARCH_LIMIT, Math.max(1, Math.floor(number)));
}

function buildSearchParams(query, options) {
  const opts = options || {};
  const normalized = String(query || '').replace(/\s+/g, ' ').trim();
  if (!normalized) throw new Error('查询不能为空');
  if (opts.signal && opts.signal.aborted) throw new Error('请求已取消');
  const requestedLang = String(opts.lang || '').toLowerCase();
  const lang = LANG_SET.has(requestedLang) ? requestedLang : 'en';
  return { query: normalized, lang, limit: normalizeLimit(opts.recallLimit) };
}

function errorMessage(error) {
  return error && error.message ? String(error.message) : '未知错误';
}

function parseUsername(value) {
  const username = String(value || '').trim().replace(/^@/, '');
  if (!/^[A-Za-z][A-Za-z0-9_]{3,31}$/.test(username)) {
    throw refError('Telegram 用户名格式无效');
  }
  return username;
}

function parseFileId(value) {
  let decoded;
  try {
    decoded = decodeURIComponent(String(value || '').trim());
  } catch {
    throw refError('文件地址编码无效');
  }
  const info = classifyUrl(decoded);
  if (!info || !info.cloudUrl) throw refError('文件地址必须是受支持的云盘链接');
  return info.cloudUrl;
}

function parseAddress(address) {
  const match = /^(channel|group|file)=(.+)$/.exec(String(address || ''));
  if (!match) throw refError('未知地址');
  const type = match[1];
  if (type === 'file') return { type, id: parseFileId(match[2]) };
  return { type, id: parseUsername(match[2]) };
}

function matchesRow(row, type, id) {
  if (rowType(row) !== type) return false;
  const urls = rowUrls(row);
  if (type === 'file') return urls.files.includes(id);
  const wanted = id.toLowerCase();
  return urls.users.some((name) => name.toLowerCase() === wanted);
}

function describeRow(row, type, id) {
  const urls = rowUrls(row);
  const data = { type, raw: row };
  if (type === 'file') {
    data.url = urls.files.find((url) => url === id) || id;
    return data;
  }
  const wanted = id.toLowerCase();
  const username = urls.users.find((name) => name.toLowerCase() === wanted) || id;
  data.username = username;
  data.url = `https://t.me/${username}`;
  return data;
}

export async function resolve(address, options = {}, ctx) {
  const { type, id } = parseAddress(address);
  for (const lang of LANGS) {
    if (options.signal && options.signal.aborted) throw new Error('请求已取消');
    const rows = await fetchRows(id, lang, RESOLVE_LIMIT, ctx);
    const matched = rows.find((row) => matchesRow(row, type, id));
    if (matched) return { type, data: describeRow(matched, type, id) };
  }
  throw Object.assign(new Error(`未在 TeleFindr 中找到匹配的 ${type} 条目`), {
    code: 'OBJECT_NOT_FOUND'
  });
}

export const engine = {
  id: ENGINE_ID,
  group: 'gateway.search',
  name: ADAPTER,
  displayName: 'TeleFindr Telegram 搜索',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: ['telegram crypto channels', 'ubuntu iso google drive']
  }],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const params = buildSearchParams(query, options);
        const rows = await fetchRows(params.query, params.lang, params.limit, ctx);
        return {
          ok: true,
          latencyMs: Date.now() - started,
          results: toResults(rows, params.limit)
        };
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
