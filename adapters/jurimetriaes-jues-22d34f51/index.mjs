const ADAPTER = 'jurimetriaes-jues-22d34f51';
const RAMOS = new Set(['criminal', 'civel']);
const REF_TYPES = new Set(['citation', 'law', 'profile']);
const CNJ = /^\d{7}-?\d{2}\.?\d{4}\.?\d\.?\d{2}\.?\d{4}$/;
const CNJ_ANY = /\d{7}-?\d{2}\.?\d{4}\.?\d\.?\d{2}\.?\d{4}/;
const NESTED_KEYS = ['resultados', 'items', 'results', 'acordaos', 'normas', 'registros', 'data'];
const PROCESS_KEYS = ['numeroProcesso', 'numero_processo', 'processo', 'numeroAcordao', 'numero_acordao', 'acordao', 'numero'];
const SUMMARY_KEYS = ['titulo', 'processo', 'numero', 'relator', 'orgao', 'camara', 'classe', 'data', 'resultado', 'ementa', 'trecho', 'resumo', 'texto'];
const ID_KEYS = ['id', 'norma_id', 'codigo', 'chave'];
const TIPO_TERMS = {
  lei: ['lei', 'estatuto', 'codigo', 'decreto', 'constituicao'],
  sumula: ['sumula'],
  tema: ['tema']
};

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function fold(value) {
  return String(value).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

function textOf(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  return content
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
}

function classify(message) {
  const text = String(message || '上游读取失败');
  const lower = fold(text);
  if (/401|403|unauthor|unauth|login|entrar|conta|plano|assinatura|permiss/.test(lower)) {
    return fail(text, 'OBJECT_AUTH_REQUIRED');
  }
  if (/404|not found|nao encontrado|inexistente/.test(lower)) {
    return fail(text, 'OBJECT_NOT_FOUND');
  }
  return fail(text, 'UPSTREAM_ERROR');
}

function parseData(result) {
  if (!result || typeof result !== 'object') throw fail('上游返回为空', 'UPSTREAM_ERROR');
  if (result.isError) throw classify(textOf(result) || '上游读取失败');
  if (result.structuredContent && typeof result.structuredContent === 'object') {
    return result.structuredContent;
  }
  const text = textOf(result);
  if (!text) throw fail('上游未返回内容', 'UPSTREAM_ERROR');
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

async function callTool(ctx, source, args) {
  let result;
  try {
    result = await ctx.mcp.call(source, args);
  } catch (error) {
    throw classify(error?.message || error);
  }
  return parseData(result);
}

function parseAddress(address) {
  const match = /^([a-z]+)=(.+)$/.exec(String(address));
  if (!match || !REF_TYPES.has(match[1])) {
    throw fail('未知的 JurimetriaES 对象地址', 'OBJECT_INVALID_REF');
  }
  return { type: match[1], params: new URLSearchParams(match[2]) };
}

function requireParam(params, key) {
  const value = (params.get(key) || '').trim();
  if (!value) throw fail(`地址缺少参数 ${key}`, 'OBJECT_INVALID_REF');
  return value;
}

function ramoParam(params, required) {
  const value = (params.get('ramo') || '').trim();
  if (!value) {
    if (required) throw fail('地址缺少参数 ramo', 'OBJECT_INVALID_REF');
    return undefined;
  }
  if (!RAMOS.has(value)) throw fail('ramo 只能为 criminal 或 civel', 'OBJECT_INVALID_REF');
  return value;
}

function itemsOf(data) {
  if (Array.isArray(data)) return data;
  if (!data || typeof data !== 'object') return [];
  for (const key of NESTED_KEYS) {
    const value = data[key];
    if (Array.isArray(value)) return value;
    if (value && typeof value === 'object') {
      const nested = itemsOf(value);
      if (nested.length) return nested;
    }
  }
  return Object.keys(data).length ? [data] : [];
}

function stringValues(value) {
  const out = [];
  const stack = [value];
  while (stack.length) {
    const current = stack.pop();
    if (current == null) continue;
    if (Array.isArray(current)) {
      stack.push(...current);
      continue;
    }
    if (typeof current === 'object') {
      stack.push(...Object.values(current));
      continue;
    }
    out.push(String(current));
  }
  return out;
}

function scalarOf(item, keys) {
  if (!item || typeof item !== 'object') return null;
  for (const key of keys) {
    const value = item[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (typeof value === 'number') return value;
  }
  return null;
}

function normMatches(item, tipo, numero, orgao) {
  const blob = fold(stringValues(item).join(' '));
  const num = fold(numero).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const numberPattern = new RegExp(`(^|\\D)${num}(\\D|$)`);
  if (!numberPattern.test(blob)) return false;
  const typeTerms = TIPO_TERMS[fold(tipo)] || [fold(tipo)];
  if (!typeTerms.some((term) => blob.includes(term))) return false;
  return !orgao || blob.includes(fold(orgao));
}

function oneLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function findProcesso(item) {
  for (const key of PROCESS_KEYS) {
    const value = item && typeof item === 'object' ? item[key] : undefined;
    if (typeof value === 'string' && CNJ.test(value.trim())) return value.trim();
  }
  for (const value of stringValues(item)) {
    const match = String(value).match(CNJ_ANY);
    if (match) return match[0];
  }
  return null;
}

function summary(item) {
  const parts = [];
  for (const key of SUMMARY_KEYS) {
    const value = item?.[key];
    if (typeof value === 'string' && value.trim()) parts.push(`${key}: ${value.trim()}`);
    else if (typeof value === 'number') parts.push(`${key}: ${value}`);
  }
  if (!parts.length) parts.push(String(JSON.stringify(item) ?? ''));
  return oneLine(parts.join(' | ')).slice(0, 4000) || '(sem resumo)';
}

function citationRef(processo, ramo) {
  return `${ADAPTER}@citation=processo=${encodeURIComponent(processo)}&ramo=${encodeURIComponent(ramo)}`;
}

function mapCandidates(list, ramo, limit) {
  const results = [];
  const seen = new Set();
  for (const item of list) {
    if (results.length >= limit) break;
    const processo = findProcesso(item);
    if (!processo) continue;
    const key = fold(processo).replace(/[^a-z0-9]/g, '');
    if (seen.has(key)) continue;
    seen.add(key);
    results.push({ ref: citationRef(processo, ramo), text: summary(item) });
  }
  return results;
}

async function resolveCitation(params, ctx) {
  const processo = requireParam(params, 'processo');
  if (!CNJ.test(processo)) throw fail('案号不符合 CNJ 格式', 'OBJECT_INVALID_REF');
  const ramo = ramoParam(params, false);
  const args = { numero: processo };
  if (ramo) args.ramo = ramo;
  const data = await callTool(ctx, 'jues_ler_acordao', args);
  return { type: 'citation', data };
}

async function resolveLaw(params, ctx) {
  const tipo = requireParam(params, 'tipo');
  const numero = requireParam(params, 'numero');
  const orgao = (params.get('orgao') || '').trim();
  const consulta = [tipo, numero, orgao].filter(Boolean).join(' ');
  const found = await callTool(ctx, 'jues_buscar_normas', { consulta });
  const matches = itemsOf(found).filter((item) => normMatches(item, tipo, numero, orgao));
  if (matches.length !== 1) throw fail('无法唯一定位该规范，请补充 tipo、numero 或 orgao', 'OBJECT_NOT_FOUND');
  const id = scalarOf(matches[0], ID_KEYS);
  if (id == null) return { type: 'law', data: matches[0] };
  const data = await callTool(ctx, 'jues_ler_norma', { id });
  return { type: 'law', data };
}

async function resolveProfile(params, ctx) {
  const nome = requireParam(params, 'nome');
  const ramo = ramoParam(params, false) || 'criminal';
  const classe = (params.get('classe') || '').trim();
  const args = { nome, ramo };
  if (classe) args.classe = classe;
  const data = await callTool(ctx, 'jues_perfil_desembargador', args);
  return { type: 'profile', data };
}

export async function resolve(address, { signal, version } = {}, ctx) {
  const { type, params } = parseAddress(address);
  if (type === 'citation') return resolveCitation(params, ctx);
  if (type === 'law') return resolveLaw(params, ctx);
  return resolveProfile(params, ctx);
}

function searchRamo(options) {
  const ramo = options?.ramo;
  if (ramo == null || ramo === '') return 'criminal';
  if (!RAMOS.has(ramo)) throw fail('ramo 只能为 criminal 或 civel', 'OBJECT_INVALID_REF');
  return ramo;
}

function normalizeRecall(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return 8;
  return Math.min(50, Math.floor(number));
}

async function runSearch(query, options, ctx) {
  const started = Date.now();
  try {
    if (typeof query !== 'string' || !query.trim()) throw fail('查询不能为空');
    if (options?.signal?.aborted) throw fail('查询已取消');
    const ramo = searchRamo(options);
    const limit = normalizeRecall(options?.recallLimit);
    const data = await callTool(ctx, 'jues_buscar_jurisprudencia', { pedido: query.trim(), ramo });
    const results = mapCandidates(itemsOf(data), ramo, limit);
    return { ok: true, latencyMs: Date.now() - started, results };
  } catch (error) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      error: { kind: 'api', message: String(error?.message || error) }
    };
  }
}

export const engine = {
  id: `gateway.search:${ADAPTER}`,
  group: 'gateway.search',
  name: ADAPTER,
  displayName: 'JurimetriaES 判例检索',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: ['HC por excesso de prazo na prisão preventiva']
  }],
  runtime: {
    kind: 'search',
    async search(query, options = {}, ctx) {
      return runSearch(query, options, ctx);
    }
  }
};
