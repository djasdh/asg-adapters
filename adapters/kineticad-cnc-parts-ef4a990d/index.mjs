const SOURCE = 'kineticad_cnc_parts_view_part';
const PART_ID = /^[A-Za-z0-9][A-Za-z0-9._~-]{0,127}$/;

function fail(message, code) {
  return Object.assign(new Error(message), { code });
}

function tryObject(text) {
  try {
    const value = JSON.parse(text);
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

function parseContent(content) {
  let parsed = null;
  const texts = [];
  const images = [];
  for (const item of content ?? []) {
    if (item?.type === 'text' && typeof item.text === 'string') {
      texts.push(item.text);
      if (!parsed) parsed = tryObject(item.text);
    } else if (item?.type === 'image' && typeof item.data === 'string') {
      images.push({ mimeType: item.mimeType ?? 'image/png', data: item.data });
    }
  }
  return { parsed, text: texts.join('\n').trim(), images };
}

function upstreamMessage(result) {
  const text = (result?.content ?? [])
    .filter((item) => item?.type === 'text' && typeof item.text === 'string')
    .map((item) => item.text)
    .join(' ')
    .trim();
  return text ? text.slice(0, 500) : '上游未说明原因';
}

function normalize(id, result) {
  if (result?.isError) {
    throw fail(`读取零件失败: ${upstreamMessage(result)}`, 'OBJECT_UPSTREAM_ERROR');
  }
  const structured = result?.structuredContent;
  if (structured && typeof structured === 'object' && !Array.isArray(structured)) {
    return { part_id: id, ...structured };
  }
  const { parsed, text, images } = parseContent(result?.content);
  if (parsed) return { part_id: id, ...parsed };
  if (!text && images.length === 0) {
    throw fail('上游未返回零件内容', 'OBJECT_UPSTREAM_ERROR');
  }
  return {
    part_id: id,
    ...(text ? { text } : {}),
    ...(images.length ? { images } : {})
  };
}

export async function resolve(address, _context, ctx) {
  const match = /^file=(.+)$/.exec(address);
  if (!match || !PART_ID.test(match[1])) {
    throw fail('地址应为 file=<part_id>，part_id 为字母数字开头的 URL 安全标识', 'OBJECT_INVALID_REF');
  }
  const id = match[1];
  const result = await ctx.mcp.call(SOURCE, { part_id: id });
  return { type: 'file', data: normalize(id, result) };
}
