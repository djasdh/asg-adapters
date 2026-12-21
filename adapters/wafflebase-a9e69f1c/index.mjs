const ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;

const KIND_ALIASES = {
  document: ['doc', 'document'],
  note: ['note', 'notes'],
  sheet: ['sheet', 'sheets', 'spreadsheet'],
  slide: ['slide', 'slides', 'presentation'],
};

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  throw error;
}

function parsePayload(result) {
  if (result?.structuredContent != null) return result.structuredContent;
  const part = result?.content?.find((item) => item?.type === 'text');
  if (!part?.text) fail('上游返回了空响应', 'OBJECT_UPSTREAM_ERROR');
  try {
    return JSON.parse(part.text);
  } catch {
    fail('上游响应不是有效 JSON', 'OBJECT_UPSTREAM_ERROR');
  }
}

function upstreamError(result) {
  const text = (result?.content ?? [])
    .map((part) => part?.text ?? '')
    .join(' ')
    .trim();
  if (/unauthor|forbidden|401|403|oauth|token/i.test(text)) {
    return ['上游要求有效授权', 'OBJECT_AUTH_REQUIRED'];
  }
  if (/not found|not_found|404/i.test(text)) {
    return ['对象不存在', 'OBJECT_NOT_FOUND'];
  }
  const detail = text ? `：${text.slice(0, 160)}` : '';
  return [`上游读取失败${detail}`, 'OBJECT_UPSTREAM_ERROR'];
}

function extractDocument(payload) {
  const raw = payload?.document ?? payload?.data ?? payload?.result ?? payload;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    fail('上游未返回文档对象', 'OBJECT_UPSTREAM_ERROR');
  }
  if (raw.id == null) fail('上游文档缺少 id', 'OBJECT_UPSTREAM_ERROR');
  return raw;
}

export async function resolve(address, _options, ctx) {
  const match = /^(document|note|sheet|slide)=(.+)$/.exec(String(address ?? ''));
  if (!match) fail('未知地址', 'OBJECT_INVALID_REF');
  const type = match[1];
  const id = match[2];
  if (!ID_RE.test(id)) fail('非法对象 ID', 'OBJECT_INVALID_REF');

  const result = await ctx.mcp.call('wafflebase_get_document', { documentId: id });
  if (result?.isError) {
    const [message, code] = upstreamError(result);
    fail(message, code);
  }

  const doc = extractDocument(parsePayload(result));
  const kind = String(doc.kind ?? doc.type ?? '').toLowerCase();
  if (kind && !KIND_ALIASES[type].includes(kind)) {
    fail('对象类型与地址不匹配', 'OBJECT_NOT_FOUND');
  }

  return {
    type,
    data: {
      id: String(doc.id),
      title: String(doc.title ?? doc.name ?? ''),
      kind: kind || KIND_ALIASES[type][0],
      url: doc.url ?? doc.link ?? null,
      updatedAt: doc.updatedAt ?? doc.updated_at ?? null,
    },
  };
}
