const ADAPTER = 'capit-net-30f4b650';
const AUTH_RE = /(401|403|unauthor|auth|oauth|token|jeton|connexion|session)/i;
const CITY_NAME_KEYS = ['ville', 'nom', 'name', 'city', 'libelle'];
const CITY_EXTRA_KEYS = ['region', 'departement', 'admin1', 'etat', 'state', 'pays_nom', 'country', 'pays'];
const CITY_LIST_KEYS = ['villes', 'results', 'resultats', 'items', 'data'];

function fail(code, message) {
  throw Object.assign(new Error(message), { code });
}

function payload(result) {
  if (!result || result.isError) {
    const detail = (result?.content || []).map((x) => x.text).filter(Boolean).join(' ') || '上游调用失败';
    fail(AUTH_RE.test(detail) ? 'OBJECT_AUTH_REQUIRED' : 'UPSTREAM_ERROR', detail);
  }
  if (result.structuredContent !== undefined) return result.structuredContent;
  const text = (result.content || []).find((x) => x.type === 'text')?.text;
  if (!text) fail('UPSTREAM_ERROR', '上游返回空响应');
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

async function call(ctx, tool, args) {
  let result;
  try {
    result = await ctx.mcp.call(tool, args);
  } catch (error) {
    const message = String(error?.message || error);
    if (AUTH_RE.test(message)) fail('OBJECT_AUTH_REQUIRED', message);
    throw error;
  }
  return payload(result);
}

function listFrom(data, keys) {
  if (Array.isArray(data)) return data;
  if (!data || typeof data !== 'object') return [];
  for (const key of keys) {
    if (Array.isArray(data[key])) return data[key];
  }
  return Object.values(data).find(Array.isArray) || [];
}

function decodePart(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    fail('OBJECT_INVALID_REF', '地址中的百分号编码无效');
  }
}

function normalize(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function textField(record, keys) {
  if (!record || typeof record !== 'object') return '';
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

function scalarField(record, keys) {
  if (!record || typeof record !== 'object') return null;
  for (const key of keys) {
    const value = record[key];
    if (value !== undefined && value !== null && value !== '') return value;
  }
  return null;
}

function countryCode(record) {
  if (!record || typeof record !== 'object') return '';
  for (const key of ['code_pays', 'country_code', 'countryCode', 'iso2', 'pays']) {
    const value = record[key];
    if (typeof value === 'string' && /^[a-z]{2}$/i.test(value.trim())) return value.trim().toUpperCase();
  }
  return '';
}

function cityName(record) {
  return textField(record, CITY_NAME_KEYS);
}

function cityText(record) {
  const name = cityName(record);
  if (!name) return '';
  const extras = CITY_EXTRA_KEYS.map((key) => textField(record, [key])).filter(Boolean);
  return extras.length ? `${name} — ${extras.join(', ')}` : name;
}

function cityRef(record) {
  const name = cityName(record);
  if (!name) return null;
  const code = countryCode(record);
  return `${ADAPTER}@city=${encodeURIComponent(name)}${code ? `|${code}` : ''}`;
}

async function resolveCity(address, ctx) {
  const match = /^city=([^|]+)(?:\|([a-z]{2}))?$/i.exec(address);
  if (!match) fail('OBJECT_INVALID_REF', '城市地址格式应为 city=<ville>|<ISO2>');
  const name = decodePart(match[1]).trim();
  const code = (match[2] || '').toUpperCase();
  if (!name) fail('OBJECT_INVALID_REF', '城市名称不能为空');
  const args = { texte: name };
  if (code) args.pays = code;
  const data = await call(ctx, 'villes_rechercher', args);
  const rows = listFrom(data, CITY_LIST_KEYS);
  const target = normalize(name);
  const hits = rows.filter((row) => normalize(cityName(row)) === target && (!code || countryCode(row) === code));
  if (hits.length === 0) fail('OBJECT_NOT_FOUND', `未找到精确匹配的城市：${name}${code ? ` (${code})` : ''}`);
  if (hits.length > 1) fail('OBJECT_AMBIGUOUS', `城市名称不唯一，请补充国家代码或改用更精确的名称：${name}`);
  return { type: 'city', data: hits[0] };
}

const NAMED_OBJECTS = {
  album: {
    type: 'album',
    pattern: /^album=(.+)$/,
    listTool: 'albums_lister',
    listKeys: ['albums'],
    nameKeys: ['titre', 'title', 'nom'],
    idKeys: ['id', 'album_id', 'identifiant'],
    detailTool: 'album_lire',
    label: '相册'
  },
  chat: {
    type: 'chat',
    pattern: /^chat=(.+)$/,
    listTool: 'chat_mes_chats',
    listKeys: ['chats'],
    nameKeys: ['nom', 'name', 'titre'],
    idKeys: ['id', 'chat_id', 'identifiant'],
    detailTool: 'chat_lire',
    label: '聊天空间'
  }
};

async function resolveNamed(address, ctx, spec) {
  const match = spec.pattern.exec(address);
  if (!match) fail('OBJECT_INVALID_REF', `${spec.label}地址格式无效`);
  const wanted = normalize(decodePart(match[1]).trim());
  if (!wanted) fail('OBJECT_INVALID_REF', `${spec.label}名称不能为空`);
  const listed = await call(ctx, spec.listTool, {});
  const rows = listFrom(listed, spec.listKeys);
  const hits = rows.filter((row) => normalize(textField(row, spec.nameKeys)) === wanted);
  if (hits.length === 0) fail('OBJECT_NOT_FOUND', `当前账号下未找到名称精确匹配的${spec.label}`);
  if (hits.length > 1) fail('OBJECT_AMBIGUOUS', `当前账号下存在多个同名${spec.label}，无法唯一确定目标`);
  const id = scalarField(hits[0], spec.idKeys);
  if (id === null) fail('UPSTREAM_ERROR', `${spec.label}列表记录缺少标识字段`);
  const data = await call(ctx, spec.detailTool, { id });
  return { type: spec.type, data };
}

async function resolveEmail(address, ctx) {
  const match = /^email=(.+)$/.exec(address);
  if (!match) fail('OBJECT_INVALID_REF', '邮箱地址格式应为 email=<adresse>');
  const email = decodePart(match[1]).trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail('OBJECT_INVALID_REF', '邮箱地址格式无效');
  const data = await call(ctx, 'scam_courriel_verifier', { courriel: email });
  return { type: 'email', data };
}

export async function resolve(address, _options, ctx) {
  if (typeof address !== 'string') fail('OBJECT_INVALID_REF', '对象地址必须是字符串');
  if (address.startsWith('city=')) return resolveCity(address, ctx);
  if (address.startsWith('album=')) return resolveNamed(address, ctx, NAMED_OBJECTS.album);
  if (address.startsWith('chat=')) return resolveNamed(address, ctx, NAMED_OBJECTS.chat);
  if (address.startsWith('email=')) return resolveEmail(address, ctx);
  fail('OBJECT_INVALID_REF', `未知的 CAPIT.NET 对象地址：${address}`);
}

function toCityResults(data, limit) {
  return listFrom(data, CITY_LIST_KEYS)
    .map((row) => {
      const ref = cityRef(row);
      const text = (cityText(row) || JSON.stringify(row)).replace(/\s+/g, ' ').trim();
      return ref && text ? { ref, text } : null;
    })
    .filter(Boolean)
    .slice(0, limit);
}

export const engine = {
  id: 'gateway.search:capit-net',
  group: 'gateway.search',
  name: 'capit-net',
  displayName: 'CAPIT.NET 城市搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['Paris', 'Tokyo', 'Montréal']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const start = Date.now();
      try {
        if (options?.signal?.aborted) throw new Error('搜索已取消');
        const data = await call(ctx, 'villes_rechercher', { texte: String(query ?? '').trim() });
        if (options?.signal?.aborted) throw new Error('搜索已取消');
        const requested = Number(options?.recallLimit);
        const limit = Number.isFinite(requested) && requested > 0 ? Math.min(50, Math.floor(requested)) : 10;
        return { ok: true, latencyMs: Date.now() - start, results: toCityResults(data, limit) };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - start,
          error: { kind: 'api', message: String(error?.message || error) }
        };
      }
    }
  }
};
