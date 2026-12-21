const ID = '[A-Za-z0-9_-]+';
const EMAIL_REF = new RegExp(`^email=(${ID})/(${ID})$`);
const NEWSLETTER_REF = new RegExp(`^newsletter=(${ID})/(${ID})$`);
const WEBHOOK_REF = new RegExp(`^webhook=(${ID})/(${ID})$`);

function invalidRef() {
  return Object.assign(new Error('未知的 Shipmail 地址'), { code: 'OBJECT_INVALID_REF' });
}

function errorText(result) {
  const blocks = Array.isArray(result?.content) ? result.content : [];
  return blocks
    .filter((block) => block?.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join(' ')
    .trim();
}

function parseResult(result) {
  const structured = result?.structuredContent;
  if (structured && typeof structured === 'object' && !Array.isArray(structured)) {
    return structured;
  }
  const text = errorText(result);
  if (!text) return null;
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function classifyError(message) {
  const text = String(message || '').toLowerCase();
  if (/401|403|unauthor|forbidden|api[_ -]?key|credential|oauth|authentication/.test(text)) {
    return 'OBJECT_AUTH_REQUIRED';
  }
  if (/404|not found|does not exist|no such/.test(text)) {
    return 'OBJECT_NOT_FOUND';
  }
  return 'OBJECT_UPSTREAM_ERROR';
}

function mapError(error) {
  const message = error?.message || (typeof error === 'string' ? error : 'Shipmail 读取失败');
  const code = error?.code === 'OBJECT_AUTH_REQUIRED' ? error.code : classifyError(message);
  return Object.assign(new Error(message || 'Shipmail 读取失败'), { code });
}

async function readObject(ctx, source, args) {
  let result;
  try {
    result = await ctx.mcp.call(source, args);
  } catch (error) {
    throw mapError(error);
  }
  if (result?.isError) {
    throw mapError(new Error(errorText(result) || 'Shipmail 上游工具返回错误'));
  }
  const data = parseResult(result);
  if (!data) {
    throw Object.assign(new Error('Shipmail 上游返回格式无效'), { code: 'OBJECT_INVALID_RESPONSE' });
  }
  return data;
}

export async function resolve(address, options, ctx) {
  if (address === 'account=status') {
    return { type: 'account', data: await readObject(ctx, 'shipmail_status', {}) };
  }

  let match = EMAIL_REF.exec(address);
  if (match) {
    const args = { organization_id: match[1], thread_id: match[2] };
    return { type: 'email', data: await readObject(ctx, 'shipmail_get_thread', args) };
  }

  match = NEWSLETTER_REF.exec(address);
  if (match) {
    const args = { organization_id: match[1], newsletter_id: match[2] };
    return { type: 'newsletter', data: await readObject(ctx, 'shipmail_get_newsletter', args) };
  }

  match = WEBHOOK_REF.exec(address);
  if (match) {
    const args = { organization_id: match[1], webhook_id: match[2] };
    return { type: 'webhook', data: await readObject(ctx, 'shipmail_get_webhook', args) };
  }

  throw invalidRef();
}
