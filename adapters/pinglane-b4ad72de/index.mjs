const ADAPTER_ID = 'pinglane-b4ad72de';

const REF_PATTERNS = {
  notification: /^notification=([A-Za-z0-9_-]{1,128})$/,
  reminder: /^reminder=([A-Za-z0-9_-]{1,128})$/,
  store: /^store=current$/
};

function failure(code, message) {
  return Object.assign(new Error(message), { code });
}

function textBlock(result) {
  const blocks = Array.isArray(result?.content) ? result.content : [];
  return blocks.find((block) => block?.type === 'text' && typeof block.text === 'string');
}

function messageOf(result) {
  const structured = result?.structuredContent;
  const direct = structured && typeof structured === 'object'
    ? (structured.message ?? structured.error)
    : null;
  if (typeof direct === 'string' && direct.trim()) return direct;
  const block = textBlock(result);
  return block?.text?.slice(0, 500) || '上游工具返回错误';
}

function classify(message) {
  if (/unauthor|forbidden|oauth|sign[ -]?in|log[ -]?in|authenticat|token|401|403/i.test(message)) {
    return 'OBJECT_AUTH_REQUIRED';
  }
  if (/not[ -]?found|does not exist|no such|unknown (campaign|reminder|store)|no (campaign|reminder)|404/i.test(message)) {
    return 'OBJECT_NOT_FOUND';
  }
  return 'OBJECT_UPSTREAM_ERROR';
}

function parsePayload(result) {
  const structured = result?.structuredContent;
  if (structured && typeof structured === 'object' && !Array.isArray(structured)) {
    return structured;
  }
  const block = textBlock(result);
  if (!block) throw failure('OBJECT_BAD_RESPONSE', '上游未返回可解析的 JSON 内容');
  let parsed;
  try {
    parsed = JSON.parse(block.text);
  } catch {
    throw failure('OBJECT_BAD_RESPONSE', '上游返回的文本不是有效 JSON');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw failure('OBJECT_BAD_RESPONSE', '上游返回的内容不是对象');
  }
  return parsed;
}

async function readTool(ctx, tool, args) {
  let result;
  try {
    result = await ctx.mcp.call(tool, args);
  } catch (error) {
    const message = error?.message || '上游 MCP 调用异常';
    throw failure(classify(message), message);
  }
  if (!result || result.isError) {
    const message = messageOf(result);
    throw failure(classify(message), message);
  }
  return parsePayload(result);
}

export async function resolve(address, _options, ctx) {
  if (typeof address !== 'string') {
    throw failure('OBJECT_INVALID_REF', '对象地址必须是字符串');
  }

  const campaign = REF_PATTERNS.notification.exec(address);
  if (campaign) {
    const data = await readTool(ctx, 'get_campaign', { campaign_id: campaign[1] });
    return { type: 'notification', data };
  }

  const reminder = REF_PATTERNS.reminder.exec(address);
  if (reminder) {
    const data = await readTool(ctx, 'get_reminder', { reminder_id: reminder[1] });
    return { type: 'reminder', data };
  }

  if (REF_PATTERNS.store.test(address)) {
    const data = await readTool(ctx, 'get_store', {});
    return { type: 'store', data };
  }

  throw failure('OBJECT_INVALID_REF', `无法识别的 ${ADAPTER_ID} 对象地址`);
}
