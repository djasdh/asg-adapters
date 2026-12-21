const SOURCE = 'ludo_ai_game_assets_get_job';
const JOB_REF = /^job=([A-Za-z0-9][A-Za-z0-9._:-]{0,127})$/;

function codedError(code, message) {
  return Object.assign(new Error(message), { code });
}

function contentText(response) {
  if (!Array.isArray(response?.content)) return '';
  return response.content
    .filter((part) => part && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
}

function throwToolError(response) {
  const message = contentText(response) || 'Ludo AI 返回工具错误';
  if (/(?:^|\D)(401|403)(?:\D|$)|unauthori[sz]ed|forbidden|api[ -]?key|authorization/i.test(message)) {
    throw codedError('OBJECT_AUTH_REQUIRED', message);
  }
  if (/(?:^|\D)404(?:\D|$)|not found|no such job/i.test(message)) {
    throw codedError('OBJECT_NOT_FOUND', message);
  }
  throw codedError('OBJECT_UPSTREAM_ERROR', message);
}

function parseJob(response) {
  if (!response || typeof response !== 'object') {
    throw codedError('OBJECT_INVALID_RESPONSE', '上游返回了无效响应');
  }
  if (response.isError) throwToolError(response);

  const structured = response.structuredContent;
  if (structured && typeof structured === 'object' && !Array.isArray(structured)) {
    return structured;
  }

  const text = contentText(response);
  if (!text) throw codedError('OBJECT_INVALID_RESPONSE', '上游响应中没有任务数据');

  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
  } catch {
    // 非 JSON 文本由下方统一报错。
  }
  throw codedError('OBJECT_INVALID_RESPONSE', '上游响应不是任务对象');
}

export async function resolve(address, _options, ctx) {
  const match = JOB_REF.exec(address);
  if (!match) throw codedError('OBJECT_INVALID_REF', '未知任务地址');

  const response = await ctx.mcp.call(SOURCE, { id: match[1], wait: 30 });
  const data = parseJob(response);
  return { type: 'job', data };
}
