const SOURCES = {
  cobertura: 'emmiudos_itcmd_cobertura',
  aliquota: 'emmiudos_itcmd_aliquotas',
  itcmd: 'emmiudos_itcmd_calcular',
  custas: 'emmiudos_itcmd_custas',
  inventario: 'emmiudos_itcmd_inventario',
};

const PARAM_ORDER = {
  cobertura: [],
  aliquota: ['uf'],
  itcmd: ['uf', 'tipo', 'valor'],
  custas: ['tribunal', 'item', 'inestimavel', 'valor'],
  inventario: ['uf', 'valor', 'venal'],
};

function badRef() {
  throw Object.assign(new Error('未知或无效的回答地址'), { code: 'OBJECT_INVALID_REF' });
}

function missing(message) {
  throw Object.assign(new Error(message), { code: 'OBJECT_NOT_FOUND' });
}

function badResponse() {
  throw Object.assign(new Error('上游响应格式异常'), { code: 'UPSTREAM_INVALID' });
}

function readParams(query, allowed) {
  const params = new URLSearchParams(query ?? '');
  for (const key of params.keys()) {
    if (!allowed.includes(key) || params.getAll(key).length !== 1) badRef();
  }
  return params;
}

function ufParam(params, key) {
  const raw = params.get(key);
  if (!raw || !/^[A-Za-z]{2}$/.test(raw)) badRef();
  return raw.toUpperCase();
}

function numberParam(params, key, optional = false) {
  const raw = params.get(key);
  if (raw === null) {
    if (optional) return undefined;
    badRef();
  }
  if (!/^\d+(?:\.\d+)?$/.test(raw)) badRef();
  const value = Number(raw);
  if (!Number.isFinite(value)) badRef();
  return value;
}

function parseCobertura(query) {
  readParams(query, []);
  return {};
}

function parseAliquota(query) {
  const params = readParams(query, ['uf']);
  return { uf: ufParam(params, 'uf') };
}

function parseItcmd(query) {
  const params = readParams(query, ['uf', 'tipo', 'valor']);
  const tipo = params.get('tipo');
  if (tipo !== 'causa_mortis' && tipo !== 'doacao') badRef();
  return { uf: ufParam(params, 'uf'), tipo, valor: numberParam(params, 'valor') };
}

function parseCustas(query) {
  const params = readParams(query, ['tribunal', 'item', 'valor', 'inestimavel']);
  const tribunal = (params.get('tribunal') ?? '').toUpperCase();
  if (!/^TJ[A-Z]{2}$/.test(tribunal)) badRef();
  const item = (params.get('item') ?? '').trim();
  if (!item) badRef();
  const hasValor = params.has('valor');
  const hasInestimavel = params.has('inestimavel');
  if (hasValor === hasInestimavel) badRef();
  if (!hasInestimavel) return { tribunal, item, valor: numberParam(params, 'valor') };
  if (params.get('inestimavel') !== 'true') badRef();
  return { tribunal, item, inestimavel: true };
}

function parseInventario(query) {
  const params = readParams(query, ['uf', 'valor', 'venal']);
  const args = { uf: ufParam(params, 'uf'), valor: numberParam(params, 'valor') };
  const venal = numberParam(params, 'venal', true);
  if (venal !== undefined) args.venal = venal;
  return args;
}

const OP_PARSERS = {
  cobertura: parseCobertura,
  aliquota: parseAliquota,
  itcmd: parseItcmd,
  custas: parseCustas,
  inventario: parseInventario,
};

function canonicalQuery(op, args) {
  const params = new URLSearchParams();
  for (const key of PARAM_ORDER[op]) {
    if (args[key] !== undefined) params.set(key, String(args[key]));
  }
  return params.toString();
}

function parseRef(address) {
  const match = /^(answer|law|article)=([a-z]+)(?:\?(.*))?$/.exec(address);
  if (!match) badRef();
  const parser = OP_PARSERS[match[2]];
  if (!parser) badRef();
  const args = parser(match[3] ?? '');
  return { type: match[1], op: match[2], args, query: canonicalQuery(match[2], args) };
}

function parseText(result) {
  const text = result.content?.[0]?.text;
  if (typeof text !== 'string') badResponse();
  try {
    return JSON.parse(text);
  } catch {
    badResponse();
  }
}

async function callTool(op, args, ctx) {
  const result = await ctx.mcp.call(SOURCES[op], args);
  if (result.isError) {
    throw Object.assign(new Error('上游计算工具返回错误'), { code: 'UPSTREAM_ERROR' });
  }
  const data = result.structuredContent ?? parseText(result);
  if (!data || typeof data !== 'object' || Array.isArray(data)) badResponse();
  return data;
}

function projectSource(data, type) {
  const fonte = data.fonte;
  if (!fonte || typeof fonte !== 'object' || Array.isArray(fonte)) {
    missing('上游回答未提供法律来源');
  }
  const target = type === 'law' ? 'lei' : 'artigo';
  if (typeof fonte[target] !== 'string' || !fonte[target]) {
    missing('上游回答未提供所需法律来源字段');
  }
  const out = { [target]: fonte[target] };
  for (const key of ['lei', 'url', 'data_conferencia']) {
    if (typeof fonte[key] === 'string' && fonte[key]) out[key] = fonte[key];
  }
  return out;
}

function refFor(type, spec) {
  return `${type}=${spec.op}${spec.query ? `?${spec.query}` : ''}`;
}

function buildLinks(spec, data) {
  const fonte = data.fonte;
  if (!fonte || typeof fonte !== 'object') return undefined;
  const links = {};
  if (typeof fonte.lei === 'string' && fonte.lei) {
    links.lei = { ref: refFor('law', spec), text: fonte.lei };
  }
  if (typeof fonte.artigo === 'string' && fonte.artigo) {
    links.artigo = { ref: refFor('article', spec), text: fonte.artigo };
  }
  return Object.keys(links).length ? links : undefined;
}

export async function resolve(address, _options, ctx) {
  const spec = parseRef(address);
  const data = await callTool(spec.op, spec.args, ctx);
  if (spec.type !== 'answer') {
    return { type: spec.type, data: projectSource(data, spec.type) };
  }
  const links = buildLinks(spec, data);
  return links ? { type: 'answer', data, links } : { type: 'answer', data };
}
