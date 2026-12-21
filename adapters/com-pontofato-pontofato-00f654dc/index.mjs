const ADAPTER_ID = 'com-pontofato-pontofato-00f654dc';
const ROW_KEYS = [
  'items', 'resultados', 'results', 'ceps', 'pontos', 'empresas',
  'unidades', 'logradouros', 'enderecos', 'registros', 'sugestoes'
];
const CEP_KEYS = ['cep', 'codigo_postal', 'postal_code', 'cep8'];

function fail(message, code) {
  throw Object.assign(new Error(message), { code });
}

function ref(suffix) {
  return `${ADAPTER_ID}@${suffix}`;
}

function formatCep(cep) {
  return `${cep.slice(0, 5)}-${cep.slice(5)}`;
}

function oneLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function isTextPart(part) {
  return part && part.type === 'text' && typeof part.text === 'string';
}

function responseText(response) {
  const parts = Array.isArray(response && response.content) ? response.content : [];
  return parts.filter(isTextPart).map((part) => part.text).join('\n').trim();
}

function parseTextPayload(text) {
  if (!text) fail('上游返回空响应', 'OBJECT_INVALID_RESPONSE');
  try {
    return JSON.parse(text);
  } catch {
    fail('上游文本响应不是 JSON', 'OBJECT_INVALID_RESPONSE');
  }
}

function payloadOf(response) {
  if (response && response.structuredContent && typeof response.structuredContent === 'object') {
    return response.structuredContent;
  }
  return parseTextPayload(responseText(response));
}

function upstreamFailure(response) {
  const text = oneLine(responseText(response));
  if (/oauth|unauth|unauthor|forbidden|login|token|401|403/i.test(text)) {
    fail(text || '上游要求认证', 'OBJECT_AUTH_REQUIRED');
  }
  if (/not found|404|não encontrado|nao encontrado/i.test(text)) {
    fail(text || '上游对象不存在', 'OBJECT_NOT_FOUND');
  }
  fail(text.slice(0, 300) || '上游工具返回错误', 'OBJECT_UPSTREAM_ERROR');
}

async function callTool(ctx, name, args) {
  let response;
  try {
    response = await ctx.mcp.call(name, args);
  } catch (error) {
    if (error && typeof error.code === 'string' && error.code.startsWith('OBJECT_')) throw error;
    fail(error && error.message ? error.message : `调用 ${name} 失败`, 'OBJECT_UPSTREAM_ERROR');
  }
  if (!response || response.isError) upstreamFailure(response);
  return payloadOf(response);
}

function findRows(raw) {
  if (Array.isArray(raw)) return raw;
  if (raw && typeof raw === 'object') {
    for (const key of ROW_KEYS) {
      if (Array.isArray(raw[key])) return raw[key];
    }
    if (Array.isArray(raw.data)) return raw.data;
    if (raw.data && typeof raw.data === 'object') return findRows(raw.data);
  }
  fail('上游响应中没有可识别的记录数组', 'OBJECT_INVALID_RESPONSE');
}

function digitsCep(value) {
  if (typeof value === 'number' && Number.isInteger(value)) {
    const text = String(value);
    return text.length === 8 ? text : null;
  }
  const match = /(\d{5}-?\d{3})/.exec(String(value ?? ''));
  return match ? match[1].replace(/\D/g, '') : null;
}

function directCep(object) {
  if (!object || typeof object !== 'object') return null;
  for (const key of CEP_KEYS) {
    const cep = digitsCep(object[key]);
    if (cep) return cep;
  }
  return null;
}

function rowCep(row) {
  const own = directCep(row);
  if (own) return own;
  if (!row || typeof row !== 'object') return null;
  for (const key of ['endereco', 'local', 'resumo', 'localizacao']) {
    const cep = directCep(row[key]);
    if (cep) return cep;
  }
  return null;
}

function toNumber(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function coordsFrom(object) {
  if (!object || typeof object !== 'object') return null;
  for (const [latKey, lonKey] of [
    ['latitude', 'longitude'], ['lat', 'lon'], ['lat', 'lng'], ['latitude', 'lng']
  ]) {
    const lat = toNumber(object[latKey]);
    const lon = toNumber(object[lonKey]);
    if (lat !== null && lon !== null) return { lat, lon };
  }
  return null;
}

function extractCoords(raw) {
  const summary = raw && raw.resumo ? raw.resumo : raw;
  const candidates = [
    summary && summary.centro,
    summary && summary.coordenadas,
    summary && summary.localizacao,
    summary,
    raw && raw.centro,
    raw
  ];
  for (const candidate of candidates) {
    const coords = coordsFrom(candidate);
    if (coords) return coords;
  }
  fail('CEP 响应中未找到坐标', 'OBJECT_INVALID_RESPONSE');
}

function recordText(row, cep) {
  return oneLine(`${formatCep(cep)} ${JSON.stringify(row)}`);
}

function addressRef(cep) {
  return ref(`address=${cep}`);
}

function addressLinks(cep) {
  return {
    units: {
      ref: ref(`address=${cep};view=unidades`),
      text: `CEP ${formatCep(cep)} 的门牌与单元明细`
    },
    companies: {
      ref: ref(`company=${cep}`),
      text: `CEP ${formatCep(cep)} 的公司登记页`
    },
    nearby: {
      ref: ref(`location=cep:${cep};radius=1000`),
      text: `CEP ${formatCep(cep)} 周边 1000 米的 CEP`
    }
  };
}

async function resolveUnits(cep, ctx) {
  const raw = await callTool(ctx, 'unidades', { cep });
  return {
    type: 'address',
    data: { view: 'unidades', cep, payload: raw }
  };
}

async function resolveAddressObject(cep, address, ctx) {
  if (address.includes(';view=unidades')) return resolveUnits(cep, ctx);
  const data = await callTool(ctx, 'cep', { cep });
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    fail('cep 响应不是对象', 'OBJECT_INVALID_RESPONSE');
  }
  return { type: 'address', data, links: addressLinks(cep) };
}

async function resolveAddress(address, ctx) {
  const match = /^address=(\d{8})(?:;view=unidades)?$/.exec(address);
  if (!match) fail('未知 address 地址', 'OBJECT_INVALID_REF');
  return resolveAddressObject(match[1], address, ctx);
}

async function resolveCompany(address, ctx) {
  const match = /^company=(\d{8})$/.exec(address);
  if (!match) fail('未知 company 地址', 'OBJECT_INVALID_REF');
  const cep = match[1];
  const data = await callTool(ctx, 'empresas', { cep });
  if (!data || typeof data !== 'object') {
    fail('empresas 响应不是对象', 'OBJECT_INVALID_RESPONSE');
  }
  return {
    type: 'company',
    data,
    links: {
      address: {
        ref: addressRef(cep),
        text: `CEP ${formatCep(cep)} 的地址与摘要`
      }
    }
  };
}

function nearbyItems(rows) {
  const items = [];
  for (const row of rows) {
    const cep = rowCep(row);
    if (cep) items.push({ ref: addressRef(cep), text: recordText(row, cep) });
  }
  if (rows.length > 0 && items.length === 0) {
    fail('raio 响应中的记录均无可解析 CEP', 'OBJECT_INVALID_RESPONSE');
  }
  return items;
}

async function resolveLocation(address, ctx) {
  const match = /^location=cep:(\d{8});radius=(\d{1,4})$/.exec(address);
  if (!match) fail('未知 location 地址', 'OBJECT_INVALID_REF');
  const cep = match[1];
  const radius = Number(match[2]);
  if (!Number.isInteger(radius) || radius < 1 || radius > 2000) {
    fail('radius 必须为 1 到 2000 米的整数', 'OBJECT_INVALID_REF');
  }
  const cepData = await callTool(ctx, 'cep', { cep });
  const coords = extractCoords(cepData);
  const raw = await callTool(ctx, 'raio', { lat: coords.lat, lon: coords.lon, raio: radius });
  const rows = findRows(raw);
  return {
    type: 'location',
    data: {
      origin: { cep, lat: coords.lat, lon: coords.lon },
      radius_m: radius,
      items: nearbyItems(rows),
      meta: raw
    },
    links: {
      origin: {
        ref: addressRef(cep),
        text: `圆心 CEP ${formatCep(cep)} 的地址与摘要`
      }
    }
  };
}

export async function resolve(address, { signal, version }, ctx) {
  if (typeof address !== 'string') fail('地址必须是字符串', 'OBJECT_INVALID_REF');
  if (address.startsWith('address=')) return resolveAddress(address, ctx);
  if (address.startsWith('company=')) return resolveCompany(address, ctx);
  if (address.startsWith('location=')) return resolveLocation(address, ctx);
  fail('未知地址类型', 'OBJECT_INVALID_REF');
}

function parseLimit(options) {
  const value = Number(options && options.recallLimit);
  if (!Number.isFinite(value)) return 10;
  return Math.max(1, Math.min(50, Math.floor(value)));
}

async function searchByCep(cep, ctx) {
  const data = await callTool(ctx, 'cep', { cep });
  const summary = data && data.resumo ? data.resumo : data;
  return [{
    ref: addressRef(cep),
    text: oneLine(`CEP ${formatCep(cep)} ${JSON.stringify(summary)}`)
  }];
}

function streetResults(raw, limit) {
  const results = [];
  for (const row of findRows(raw)) {
    const cep = rowCep(row);
    if (cep) results.push({ ref: addressRef(cep), text: recordText(row, cep) });
    if (results.length >= limit) break;
  }
  return results;
}

async function runSearch(query, options, ctx) {
  const text = oneLine(query);
  if (!text) fail('查询不能为空', 'OBJECT_INVALID_REF');
  const limit = parseLimit(options);
  const cepMatch = /^(\d{5}-?\d{3})$/.exec(text);
  if (cepMatch) return searchByCep(cepMatch[1].replace(/\D/g, ''), ctx);
  const raw = await callTool(ctx, 'buscar', { rua: text });
  return streetResults(raw, limit);
}

export const engine = {
  id: 'gateway.search:pontofato',
  group: 'gateway.search',
  name: 'pontofato',
  displayName: 'PontoFato 街道搜索',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: ['Avenida Paulista', 'Praça da Sé', '70040010']
  }],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const results = await runSearch(query, options, ctx);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: {
            kind: 'api',
            message: error && error.message ? error.message : '搜索失败'
          }
        };
      }
    }
  }
};
