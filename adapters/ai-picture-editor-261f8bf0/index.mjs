const SOURCE = 'ai_picture_editor_get_task_status';

function failure(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function classify(message) {
  const text = String(message || '');
  if (/401|403|unauthor|forbidden|api.?key|credential|bearer/i.test(text)) {
    return failure('AI Picture Editor 需要有效 API 密钥', 'OBJECT_AUTH_REQUIRED');
  }
  if (/not.?found|404|unknown task|no such task|task.?(id)?.?invalid/i.test(text)) {
    return failure('AI Picture Editor 任务不存在', 'OBJECT_NOT_FOUND');
  }
  return failure(`读取 AI Picture Editor 任务失败：${text || '上游未提供错误信息'}`);
}

function textOf(result) {
  const blocks = Array.isArray(result?.content) ? result.content : [];
  const block = blocks.find((item) => item?.type === 'text' && typeof item.text === 'string');
  return block?.text ?? '';
}

function parseTask(result) {
  if (result?.isError) throw classify(textOf(result) || '上游工具返回错误');
  const text = textOf(result);
  let data = result?.structuredContent;
  if (data == null) {
    if (!text) throw failure('上游未返回任务数据');
    try {
      data = JSON.parse(text);
    } catch {
      throw failure('上游返回的任务数据不是有效 JSON');
    }
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw failure('上游未返回任务对象');
  }
  if (data.error && data.task_id === undefined && data.status === undefined) {
    throw classify(String(data.error));
  }
  return data;
}

export async function resolve(address, options, ctx) {
  const match = /^task=([^\s]+)$/.exec(address);
  if (!match) {
    throw failure('任务引用格式应为 task=<task_id>', 'OBJECT_INVALID_REF');
  }
  let result;
  try {
    result = await ctx.mcp.call(SOURCE, { task_id: match[1] });
  } catch (error) {
    throw classify(error?.message || String(error));
  }
  return { type: 'task', data: parseTask(result) };
}
