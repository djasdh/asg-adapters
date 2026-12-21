const SOURCE_ID = 'lfg_atlas_5646ab78_find_groups';
const GAME_PATTERN = /^group=([A-Za-z0-9][A-Za-z0-9_-]*)$/;

function invalidRef() {
  return Object.assign(new Error('地址格式无效，应为 group=<游戏 slug>'), {
    code: 'OBJECT_INVALID_REF',
  });
}

function upstreamFailed() {
  return Object.assign(new Error('LFG Atlas 读取失败'), {
    code: 'OBJECT_UNAVAILABLE',
  });
}

function responseText(result) {
  if (!Array.isArray(result?.content)) return '';
  return result.content
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
}

function normalizeData(result) {
  if (result?.isError) throw upstreamFailed();

  const structured = result?.structuredContent;
  if (structured && typeof structured === 'object' && !Array.isArray(structured)) {
    return structured;
  }

  const text = responseText(result);
  if (!text) throw upstreamFailed();

  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { text };
  }

  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
  return { value: parsed };
}

export async function resolve(address, _options, ctx) {
  const match = GAME_PATTERN.exec(address);
  if (!match) throw invalidRef();

  const game = match[1].toLowerCase();
  const result = await ctx.mcp.call(SOURCE_ID, { game });
  return { type: 'group', data: normalizeData(result) };
}
