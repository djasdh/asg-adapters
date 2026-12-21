const ID_PATTERN = '[A-Za-z0-9][A-Za-z0-9._:-]{0,199}';

const OBJECTS = new Map([
  ['contract', {
    ref: new RegExp(`^contract=(${ID_PATTERN})$`),
    source: 'databook_nyc_get_contract',
    argument: 'contract_id',
    container: 'contract'
  }],
  ['law', {
    ref: new RegExp(`^law=(${ID_PATTERN})$`),
    source: 'databook_nyc_get_law',
    argument: 'law_id',
    container: 'law'
  }],
  ['project', {
    ref: new RegExp(`^project=(${ID_PATTERN})$`),
    source: 'databook_nyc_get_project',
    argument: 'project_id',
    container: 'project'
  }]
]);

function failure(code, message) {
  return Object.assign(new Error(message), {code});
}

function upstreamMessage(result) {
  const content = Array.isArray(result.content) ? result.content : [];
  const item = content.find(entry => entry && entry.type === 'text' && typeof entry.text === 'string');
  return item ? item.text : '';
}

function classifyFailure(message) {
  if (/not[\s_-]*found|\b404\b|no such|不存在/i.test(message)) {
    return failure('OBJECT_NOT_FOUND', '上游未找到该对象');
  }
  if (/\b401\b|\b403\b|unauthori[sz]ed|forbidden|api[ _-]?key|bearer|凭据/i.test(message)) {
    return failure('OBJECT_AUTH_REQUIRED', '上游要求额外凭据');
  }
  const suffix = message ? `：${message.slice(0, 200)}` : '';
  return failure('UPSTREAM_ERROR', `上游读取失败${suffix}`);
}

function unwrap(data, preferred) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return data;
  for (const key of [preferred, 'capital_project', 'data', 'item', 'result']) {
    const value = data[key];
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  }
  return data;
}

function readPayload(result, container) {
  if (result.isError) throw classifyFailure(upstreamMessage(result));

  let data = result.structuredContent;
  if (data == null) {
    const text = upstreamMessage(result);
    if (!text) throw failure('UPSTREAM_ERROR', '上游未返回数据');
    try {
      data = JSON.parse(text);
    } catch {
      throw failure('UPSTREAM_ERROR', '上游返回内容无法解析');
    }
  }

  data = unwrap(data, container);
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw failure('UPSTREAM_ERROR', '上游返回的不是对象记录');
  }
  return data;
}

export async function resolve(address, _options, ctx) {
  for (const [type, definition] of OBJECTS) {
    const match = definition.ref.exec(address);
    if (!match) continue;

    const result = await ctx.mcp.call(definition.source, {
      [definition.argument]: match[1]
    });
    const data = readPayload(result, definition.container);
    return {type, data};
  }

  throw failure('OBJECT_INVALID_REF', '未知地址');
}
