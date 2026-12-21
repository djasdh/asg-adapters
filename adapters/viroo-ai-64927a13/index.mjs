const WORKFLOWS = new Set([
  'animate-photo',
  'product-video',
  'story-scene',
  'tiktok-video',
  'ugc-ad',
  'clone-viral-video',
]);

function codedError(message, code) {
  return Object.assign(new Error(message), { code });
}

function resultText(result) {
  const parts = Array.isArray(result?.content) ? result.content : [];
  return parts
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
}

function upstreamError(result) {
  const message = resultText(result) || '上游读取工作流失败';
  if (/unauthor|401|sign[\s-]?in|auth|login/i.test(message)) {
    return codedError(message, 'OBJECT_AUTH_REQUIRED');
  }
  return codedError(message, 'OBJECT_READ_FAILED');
}

function toData(name, result) {
  if (result?.structuredContent && typeof result.structuredContent === 'object') {
    return { name, ...result.structuredContent };
  }
  const guidance = resultText(result);
  if (!guidance) throw codedError('上游未返回工作流内容', 'OBJECT_READ_FAILED');
  return { name, guidance };
}

export async function resolve(address, options, ctx) {
  const match = /^workflow=([a-z0-9-]+)$/.exec(address);
  if (!match) throw codedError('未知地址，应为 workflow=<工作流名称>', 'OBJECT_INVALID_REF');
  const name = match[1];
  if (!WORKFLOWS.has(name)) {
    throw codedError(`未收录的工作流：${name}`, 'OBJECT_NOT_FOUND');
  }
  const result = await ctx.mcp.call('viroo_get_workflow', { name });
  if (result?.isError) throw upstreamError(result);
  return { type: 'workflow', data: toData(name, result) };
}
