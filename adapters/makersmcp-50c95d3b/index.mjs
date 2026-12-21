const TOPIC_PATTERN = '[a-z0-9]+(?:-[a-z0-9]+)*';
const ADDRESS_PATTERN = new RegExp(`^playbook=(${TOPIC_PATTERN})$`);

function failure(message, code) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function resultText(result) {
  if (result?.isError) {
    throw failure('上游未能返回该制作主题', 'OBJECT_READ_FAILED');
  }
  const content = Array.isArray(result?.content) ? result.content : [];
  const text = content
    .filter(part => part?.type === 'text' && typeof part.text === 'string')
    .map(part => part.text)
    .join('\n')
    .trim();
  if (text) return text;
  if (result?.structuredContent !== undefined) {
    const structured = result.structuredContent;
    const serialized = typeof structured === 'string'
      ? structured.trim()
      : JSON.stringify(structured);
    if (serialized) return serialized;
  }
  throw failure('上游返回的制作主题内容为空', 'OBJECT_READ_FAILED');
}

export async function resolve(address, options, ctx) {
  const match = ADDRESS_PATTERN.exec(address);
  if (!match) {
    throw failure('未知地址：需要 makersmcp-50c95d3b@playbook=<topic>', 'OBJECT_INVALID_REF');
  }
  const topic = match[1];
  let result;
  try {
    result = await ctx.mcp.call('makersmcp_playbook', { topics: [topic] });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw failure(`读取制作主题失败：${reason}`, 'OBJECT_READ_FAILED');
  }
  return {
    type: 'playbook',
    data: {
      topic,
      text: resultText(result)
    }
  };
}
