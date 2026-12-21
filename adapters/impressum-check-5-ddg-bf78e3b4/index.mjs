const ADAPTER = 'impressum-check-5-ddg-bf78e3b4';
const CHECK_ADDRESS = /^check=(https?:\/\/\S+)$/;
const FIELD_ADDRESS = /^pflichtfeld=([a-z0-9_]+)$/;
const CATALOG_ADDRESS = /^pflichtangaben=ddg$/;

function fail(message, code) {
  const err = new Error(message);
  if (code) err.code = code;
  return err;
}

function textOf(result) {
  if (!Array.isArray(result?.content)) return '';
  return result.content
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join(' ')
    .trim();
}

function payload(result) {
  if (result?.isError) {
    const detail = textOf(result);
    throw fail(detail ? `上游读取失败：${detail}` : '上游读取失败');
  }
  const structured = result?.structuredContent;
  if (structured && typeof structured === 'object') return structured;
  const text = textOf(result);
  if (!text) throw fail('上游未返回可解析内容');
  try {
    return JSON.parse(text);
  } catch {
    throw fail('上游返回内容不是合法 JSON');
  }
}

async function loadPflicht(ctx) {
  const result = await ctx.mcp.call('get_impressum_pflichtangaben', {});
  const data = payload(result);
  if (!Array.isArray(data?.pflichtfelder)) throw fail('上游 Pflichtangaben 数据格式异常');
  return data;
}

function catalogLink() {
  return {
    ref: `${ADAPTER}@pflichtangaben=ddg`,
    text: 'Impressum-Pflichtangaben nach § 5 DDG',
  };
}

async function resolveCheck(address, ctx) {
  const match = CHECK_ADDRESS.exec(address);
  if (!match) throw fail('check 地址格式应为 check=<http(s)://…>', 'OBJECT_INVALID_REF');
  const result = await ctx.mcp.call('check_impressum', { url: match[1] });
  const data = payload(result);
  if (typeof data?.host !== 'string' || typeof data?.ampel !== 'string') {
    throw fail('上游检查结果格式异常');
  }
  return {
    type: 'check',
    data,
    links: { pflichtangaben: catalogLink() },
  };
}

async function resolveField(address, ctx) {
  const match = FIELD_ADDRESS.exec(address);
  if (!match) throw fail('pflichtfeld 地址格式应为 pflichtfeld=<id>', 'OBJECT_INVALID_REF');
  const catalog = await loadPflicht(ctx);
  const field = catalog.pflichtfelder.find((item) => item && item.id === match[1]);
  if (!field) throw fail(`未找到 Pflichtfeld：${match[1]}`, 'OBJECT_NOT_FOUND');
  return {
    type: 'pflichtfeld',
    data: field,
    links: { pflichtangaben: catalogLink() },
  };
}

async function resolveCatalog(address, ctx) {
  if (!CATALOG_ADDRESS.test(address)) {
    throw fail('pflichtangaben 地址仅支持 pflichtangaben=ddg', 'OBJECT_INVALID_REF');
  }
  const catalog = await loadPflicht(ctx);
  const items = catalog.pflichtfelder.map((field) => ({
    ref: `${ADAPTER}@pflichtfeld=${field.id}`,
    text: `${field.bezeichnung} (${field.norm})`,
  }));
  return {
    type: 'pflichtangaben',
    data: {
      items,
      stand: catalog.stand,
      norm_stand: catalog.norm_stand,
      allgemeine_hinweise: catalog.allgemeine_hinweise,
      quellen: catalog.quellen,
      hinweis: catalog.hinweis,
      scope: catalog.scope,
    },
  };
}

const ROUTES = [
  ['check=', resolveCheck],
  ['pflichtfeld=', resolveField],
  ['pflichtangaben=', resolveCatalog],
];

export async function resolve(address, _options, ctx) {
  const raw = typeof address === 'string' ? address : '';
  const route = ROUTES.find(([prefix]) => raw.startsWith(prefix));
  if (!route) throw fail('未知地址', 'OBJECT_INVALID_REF');
  return route[1](raw, ctx);
}
