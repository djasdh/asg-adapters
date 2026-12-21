const ADAPTER_ID = 'relaticle-2f578ea3';
const MAX_PAGE = 1000000;

const ENTITIES = {
  company: {
    label: '公司',
    listSource: 'relaticle_list_companies',
    getSource: 'relaticle_get_company',
    title: (record) => record.name,
  },
  note: {
    label: '笔记',
    listSource: 'relaticle_list_notes',
    getSource: 'relaticle_get_note',
    title: (record) => record.title,
  },
  task: {
    label: '任务',
    listSource: 'relaticle_list_tasks',
    getSource: 'relaticle_get_task',
    title: (record) => record.title,
  },
};

const ADDRESS_PATTERN = /^(company|note|task)=(?:page:([1-9]\d*)|id:([^\s]+))$/;

function invalidRef() {
  return Object.assign(new Error('未知的 Relaticle 地址，应为 company|note|task=page:<n> 或 id:<id>'), {
    code: 'OBJECT_INVALID_REF',
  });
}

function parseAddress(address) {
  const match = ADDRESS_PATTERN.exec(address);
  if (!match) throw invalidRef();

  const entity = match[1];

  if (match[2] !== undefined) {
    const page = Number(match[2]);
    if (!Number.isSafeInteger(page) || page > MAX_PAGE) throw invalidRef();
    return { entity, kind: 'page', page };
  }

  return { entity, kind: 'id', id: match[3] };
}

function errorText(response) {
  const content = response && Array.isArray(response.content) ? response.content : [];
  const lines = content
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text);

  return lines.length > 0 ? lines.join(' ') : '上游读取失败';
}

function upstreamFailure(response) {
  const message = errorText(response);
  let code = 'OBJECT_UPSTREAM_ERROR';

  if (/not found/i.test(message)) {
    code = 'OBJECT_NOT_FOUND';
  } else if (/permission|ability|unauthor|not allowed|auth/i.test(message)) {
    code = 'OBJECT_AUTH_REQUIRED';
  }

  return Object.assign(new Error(message), { code });
}

function extractStructured(response) {
  if (response && response.structuredContent && typeof response.structuredContent === 'object') {
    return response.structuredContent;
  }

  const content = response && Array.isArray(response.content) ? response.content : [];
  const block = content.find(
    (part) => part && part.type === 'text' && typeof part.text === 'string',
  );

  if (!block) throw new Error('上游未返回结构化内容');

  try {
    return JSON.parse(block.text);
  } catch {
    throw new Error('上游返回的文本不是有效 JSON');
  }
}

async function callRead(ctx, source, args) {
  const response = await ctx.mcp.call(source, args);
  if (response && response.isError) throw upstreamFailure(response);
  return extractStructured(response);
}

function requireObject(value, message) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(message);
  }

  return value;
}

function requireArray(value, message) {
  if (!Array.isArray(value)) throw new Error(message);
  return value;
}

function requireBoolean(value, name) {
  if (typeof value !== 'boolean') {
    throw new Error(`上游响应字段 ${name} 无效`);
  }

  return value;
}

function requireInteger(value, name, minimum) {
  if (!Number.isInteger(value) || value < minimum) {
    throw new Error(`上游响应字段 ${name} 无效`);
  }

  return value;
}

function requireNullableInteger(value, name) {
  if (value === null) return null;
  return requireInteger(value, name, 1);
}

function readRecordId(record) {
  requireObject(record, '上游记录不是对象');

  if (typeof record.id !== 'string' || record.id.trim() === '') {
    throw new Error('上游记录缺少字符串 id');
  }

  return record.id;
}

function toItem(entity, record) {
  const id = readRecordId(record);
  const config = ENTITIES[entity];
  const rawTitle = config.title(record);
  const title =
    typeof rawTitle === 'string' && rawTitle.trim() !== '' ? rawTitle.trim() : id;

  const text = `${config.label} ${title} (${id})`.replace(/\s+/g, ' ').trim();

  return {
    ref: `${ADAPTER_ID}@${entity}=id:${id}`,
    text,
    data: record,
  };
}

function listPage(payload, entity) {
  requireObject(payload, '上游列表响应不是对象');
  requireArray(payload.items, '上游列表响应缺少 items');

  const page = requireInteger(payload.page, 'page', 1);
  const perPage = requireInteger(payload.per_page, 'per_page', 1);
  const total = requireInteger(payload.total, 'total', 0);
  const hasMore = requireBoolean(payload.has_more, 'has_more');
  const nextPage = requireNullableInteger(payload.next_page, 'next_page');

  return {
    items: payload.items.map((record) => toItem(entity, record)),
    page,
    per_page: perPage,
    total,
    has_more: hasMore,
    next_page: nextPage,
  };
}

function oneRecordPage(entity, record) {
  return {
    items: [toItem(entity, record)],
    page: 1,
    per_page: 1,
    total: 1,
    has_more: false,
    next_page: null,
  };
}

async function loadPage(ctx, entity, page) {
  const payload = await callRead(ctx, ENTITIES[entity].listSource, { page });
  return listPage(payload, entity);
}

async function loadRecord(ctx, entity, id) {
  const payload = await callRead(ctx, ENTITIES[entity].getSource, { id });
  requireObject(payload, '上游详情响应不是对象');
  return oneRecordPage(entity, payload.data);
}

function pageRef(entity, page) {
  return `${ADAPTER_ID}@${entity}=page:${page}`;
}

function pageLinks(entity, data) {
  const links = {};

  if (data.page > 1) {
    const previous = data.page - 1;
    links.prev = {
      ref: pageRef(entity, previous),
      text: `第 ${previous} 页`,
    };
  }

  if (data.has_more && data.next_page !== null) {
    links.next = {
      ref: pageRef(entity, data.next_page),
      text: `第 ${data.next_page} 页`,
    };
  }

  return Object.keys(links).length > 0 ? links : null;
}

export async function resolve(address, _options, ctx) {
  const parsed = parseAddress(address);
  const data =
    parsed.kind === 'page'
      ? await loadPage(ctx, parsed.entity, parsed.page)
      : await loadRecord(ctx, parsed.entity, parsed.id);

  const result = { type: parsed.entity, data };
  const links = pageLinks(parsed.entity, data);

  if (links) result.links = links;
  return result;
}
