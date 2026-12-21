const SRC = Object.freeze({
  answer: 'wikivectors_answer',
  table: 'wikivectors_table',
  page: 'wikivectors_page',
});

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function cleanMessage(value) {
  const text = typeof value === 'string' ? value : '';
  return text.replace(/wv_live_[A-Za-z0-9_-]+/g, '[REDACTED]').slice(0, 300);
}

function decodePart(part) {
  try {
    const value = decodeURIComponent(part);
    if (!value.trim()) throw new Error('empty');
    return value;
  } catch {
    throw fail('OBJECT_INVALID_REF', '地址编码无效');
  }
}

function parseAnswer(address) {
  const match = /^answer=(.+)$/.exec(address);
  if (!match) return null;
  return { question: decodePart(match[1]) };
}

function parseTable(address) {
  const match = /^table=(.+):([1-9]\d*)$/.exec(address);
  if (!match) return null;
  const index = Number(match[2]);
  if (!Number.isSafeInteger(index)) {
    throw fail('OBJECT_INVALID_REF', '表格序号无效');
  }
  return { title: decodePart(match[1]), index };
}

function parsePage(address) {
  const match = /^page=(.+)$/.exec(address);
  if (!match) return null;
  return { title: decodePart(match[1]) };
}

function upstreamError(message) {
  const text = cleanMessage(String(message || ''));
  if (/auth|api.?key|401|403|unauthor/i.test(text)) {
    return fail('OBJECT_AUTH_REQUIRED', '上游需要有效的 WIKIVECTORS_KEY');
  }
  if (/not found|no such|404|missing/i.test(text)) {
    return fail('OBJECT_NOT_FOUND', '上游未找到该对象');
  }
  return fail('OBJECT_UNAVAILABLE', text || '上游调用失败');
}

function toolText(result) {
  if (!result || !Array.isArray(result.content)) return '';
  const parts = [];
  for (const item of result.content) {
    if (item && typeof item.text === 'string' && item.text) parts.push(item.text);
  }
  return parts.join('\n');
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    throw fail('OBJECT_UNAVAILABLE', '上游响应不是合法 JSON');
  }
}

function toolData(result) {
  if (result?.isError) throw upstreamError(toolText(result));
  let raw = result ? result.structuredContent : undefined;
  if (raw === undefined) raw = toolText(result);
  if (raw === null) throw fail('OBJECT_UNAVAILABLE', '上游返回空响应');
  if (typeof raw === 'string') raw = parseJson(raw);
  if (!isObject(raw)) throw fail('OBJECT_UNAVAILABLE', '上游响应格式异常');
  return raw;
}

async function callTool(ctx, source, args) {
  let result;
  try {
    result = await ctx.mcp.call(source, args);
  } catch (error) {
    throw upstreamError(error && error.message);
  }
  return toolData(result);
}

function textOr(value, fallback) {
  return typeof value === 'string' ? value : fallback;
}

function nullableText(value) {
  return typeof value === 'string' ? value : null;
}

function arrayOrEmpty(value) {
  return Array.isArray(value) ? value : [];
}

function countOrNull(value) {
  if (value === undefined || value === null || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function normalizeAnswer(raw, question) {
  const base = {
    query: textOr(raw.query, question),
    sources: arrayOrEmpty(raw.sources),
  };
  if (raw.answered === false) {
    return { ...base, answered: false, answer: null };
  }
  if (typeof raw.answer !== 'string' || !raw.answer.trim()) {
    throw fail('OBJECT_UNAVAILABLE', '回答响应缺少 answer');
  }
  return { ...base, answered: true, answer: raw.answer };
}

function tableNumber(item) {
  const value = item.index ?? item.number ?? item.table;
  return Number(value);
}

function findTable(list, index) {
  for (const item of list) {
    if (isObject(item) && tableNumber(item) === index) return item;
  }
  const candidate = list[index - 1];
  return isObject(candidate) ? candidate : null;
}

function tableFrom(raw, index) {
  if (isObject(raw.table)) return raw.table;
  if (Array.isArray(raw.tables)) {
    const found = findTable(raw.tables, index);
    if (found) return found;
  }
  if (Array.isArray(raw.columns)) return raw;
  throw fail('OBJECT_NOT_FOUND', '未找到指定的维基百科表格');
}

function normalizeTable(raw, title, index) {
  const table = tableFrom(raw, index);
  if (!Array.isArray(table.columns) || !Array.isArray(table.rows)) {
    throw fail('OBJECT_UNAVAILABLE', '表格响应缺少 columns 或 rows');
  }
  const total = raw.tables_total ?? raw.tablesTotal;
  const attribution = raw.attribution ?? table.attribution;
  return {
    title: textOr(raw.title, title),
    table: index,
    tables_total: countOrNull(total),
    section: textOr(table.section, ''),
    caption: textOr(table.caption, ''),
    columns: table.columns,
    rows: table.rows,
    attribution: nullableText(attribution),
  };
}

function pickPage(raw) {
  if (Array.isArray(raw)) return raw.length ? raw[0] : null;
  if (Array.isArray(raw.pages)) return raw.pages.length ? raw.pages[0] : null;
  if (isObject(raw.page)) return raw.page;
  return null;
}

function normalizePage(raw) {
  const page = pickPage(raw);
  if (!isObject(page) || page.found === false) {
    throw fail('OBJECT_NOT_FOUND', '未找到该维基百科页面');
  }
  return page;
}

export async function resolve(address, _options, ctx) {
  const answer = parseAnswer(address);
  if (answer) {
    const raw = await callTool(ctx, SRC.answer, { question: answer.question });
    return { type: 'answer', data: normalizeAnswer(raw, answer.question) };
  }

  const table = parseTable(address);
  if (table) {
    const raw = await callTool(ctx, SRC.table, {
      title: table.title,
      table: table.index,
    });
    return { type: 'table', data: normalizeTable(raw, table.title, table.index) };
  }

  const page = parsePage(address);
  if (page) {
    const raw = await callTool(ctx, SRC.page, { titles: [page.title] });
    return { type: 'page', data: normalizePage(raw) };
  }

  throw fail('OBJECT_INVALID_REF', '未知地址');
}
