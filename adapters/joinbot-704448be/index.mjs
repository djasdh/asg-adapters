const REF_RE = /^answer=([^\s/]{1,256})$/;

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function parseAddress(address) {
  if (typeof address !== 'string') {
    throw fail('OBJECT_INVALID_REF', '地址必须是字符串');
  }
  const match = REF_RE.exec(address);
  if (!match) {
    throw fail('OBJECT_INVALID_REF', '地址应为 answer=<session_id>');
  }
  return match[1];
}

function textOf(result) {
  if (!Array.isArray(result?.content)) return '';
  let output = '';
  for (const part of result.content) {
    if (part?.type === 'text' && typeof part.text === 'string') {
      output += (output ? '\n' : '') + part.text;
    }
  }
  return output.trim();
}

function classifyError(detail) {
  const text = typeof detail === 'string' ? detail.trim() : '';
  const lower = text.toLowerCase();
  const suffix = text ? `：${text.slice(0, 300)}` : '';

  if (/unauthor|auth|sign.?in|login|forbidden|401|403|connect key/.test(lower)) {
    return fail('OBJECT_AUTH_REQUIRED', `读取回答记录需要授权或有效的 JoinBot 连接密钥${suffix}`);
  }
  if (/not.?found|no transcript|expired|deleted|404/.test(lower)) {
    return fail('OBJECT_NOT_FOUND', `未找到该会话的转录${suffix}`);
  }
  return fail('OBJECT_READ_FAILED', `上游 get_transcript 调用失败${suffix}`);
}

function parseText(text) {
  if (!text) return null;
  try {
    const value = JSON.parse(text);
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

function payloadOf(result) {
  const structured = result?.structuredContent;
  if (structured && typeof structured === 'object' && !Array.isArray(structured)) {
    return structured;
  }

  const text = textOf(result);
  const parsed = parseText(text);
  if (parsed) return parsed;
  if (text) return { transcript_text: text };

  throw classifyError('');
}

export async function resolve(address, options, ctx) {
  const sessionId = parseAddress(address);

  let result;
  try {
    result = await ctx.mcp.call('joinbot_transcript', { session_id: sessionId });
  } catch (error) {
    throw classifyError(error instanceof Error ? error.message : String(error));
  }

  if (result?.isError) {
    throw classifyError(textOf(result));
  }

  const payload = payloadOf(result);
  const data = Object.assign({}, payload, { session_id: sessionId });
  return { type: 'answer', data };
}
