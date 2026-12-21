const ADAPTER_ID = 'bootpay-3f36f376';

function decodeContent(result) {
  const payload = result?.structuredContent
    ?? result?.content?.find((item) => item?.type === 'text')?.text;
  if (payload == null || (typeof payload === 'string' && !payload.trim())) {
    throw new Error('文档内容为空');
  }
  if (typeof payload !== 'string') return payload;
  try {
    const parsed = JSON.parse(payload);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
  } catch {
    // 纯文本正文也是有效文档内容
  }
  return { content: payload };
}

function normalizeDocument(id, payload) {
  if (typeof payload === 'string') return { id, content: payload };
  return { ...payload, id: payload.id ?? id };
}

export async function resolve(address, _options, ctx) {
  const match = /^document=(.+)$/.exec(address);
  if (!match) {
    throw Object.assign(new Error(`未知地址: ${address}`), { code: 'OBJECT_INVALID_REF' });
  }
  const id = match[1];
  if (!id.trim()) {
    throw Object.assign(new Error('文档 ID 不能为空'), { code: 'OBJECT_INVALID_REF' });
  }
  const result = await ctx.mcp.call('bootpay_3f36f376_get_doc', { id });
  if (result?.isError) {
    const reason = result.content?.find((item) => item?.type === 'text')?.text ?? '未知错误';
    throw new Error(`读取 Bootpay 文档失败: ${reason}`);
  }
  const payload = decodeContent(result);
  const data = normalizeDocument(id, payload);
  return { type: 'document', data };
}
