const PREFIX = 'pa-cafe-7cb5a43c@';
const LIST_SOURCE = 'pa_cafe_list';
const NOTICE_SOURCE = 'pa_cafe_notice_list';
const WORKSPACE_REF = `${PREFIX}workspace=current`;
const TASK_RE = /^task=(mine|all)(?:\?cursor=([^&]+))?$/;

function failure(message, code = 'OBJECT_READ_FAILED') {
  return Object.assign(new Error(message), { code });
}

function firstText(result) {
  const content = result?.content;
  if (!Array.isArray(content)) return '';
  const part = content.find((item) => item?.type === 'text' && typeof item.text === 'string');
  return part?.text ?? '';
}

function errorDetail(result) {
  const structured = result?.structuredContent;
  const text = firstText(result);
  if (typeof structured?.message === 'string') return structured.message;
  if (typeof structured?.code === 'string') return structured.code;
  if (text) return text;
  return '上游未返回错误详情';
}

function decodeResult(result, label) {
  if (!result) throw failure(`${label}失败：上游无响应`);
  if (result.isError) throw failure(`${label}失败：${errorDetail(result)}`);
  if (result.structuredContent != null) return result.structuredContent;
  const text = firstText(result);
  if (!text) throw failure(`${label}失败：响应没有结构化内容`);
  try {
    return JSON.parse(text);
  } catch {
    throw failure(`${label}失败：文本响应不是 JSON`);
  }
}

function asObject(value, label) {
  if (value === null) throw failure(`${label}返回空值`);
  if (typeof value !== 'object') throw failure(`${label}返回的不是对象`);
  if (Array.isArray(value)) throw failure(`${label}返回了数组而非对象`);
  return value;
}

async function callSource(ctx, source, args, label) {
  const result = await ctx.mcp.call(source, args);
  return decodeResult(result, label);
}

function nextCursorOf(data) {
  if (typeof data.nextCursor !== 'string') return null;
  if (!data.nextCursor) return null;
  return data.nextCursor;
}

function workspaceLinks() {
  return {
    notes: { ref: `${PREFIX}note=board`, text: '当前小屋公告板' },
    myTasks: { ref: `${PREFIX}task=mine`, text: '我的未完成任务' },
    allTasks: { ref: `${PREFIX}task=all`, text: '全部可读任务' }
  };
}

function taskLinks(view, data) {
  const links = { workspace: { ref: WORKSPACE_REF, text: '当前小屋目录' } };
  const cursor = nextCursorOf(data);
  if (!cursor) return links;
  links.next = {
    ref: `${PREFIX}task=${view}?cursor=${encodeURIComponent(cursor)}`,
    text: '下一页任务'
  };
  return links;
}

function parseTask(address) {
  const match = TASK_RE.exec(address);
  if (!match) return null;
  let cursor = null;
  if (match[2]) {
    try {
      cursor = decodeURIComponent(match[2]);
    } catch {
      throw failure('任务游标编码无效', 'OBJECT_INVALID_REF');
    }
  }
  return { view: match[1], cursor };
}

function taskArguments(parsed) {
  const args = { section: 'tasks', mine: parsed.view === 'mine', limit: 100 };
  if (parsed.cursor) args.taskCursor = parsed.cursor;
  return args;
}

async function readWorkspace(ctx) {
  const raw = await callSource(ctx, LIST_SOURCE, {}, '读取小屋目录');
  const data = asObject(raw, '小屋目录');
  return { type: 'workspace', data, links: workspaceLinks() };
}

async function readNote(ctx) {
  const raw = await callSource(ctx, NOTICE_SOURCE, {}, '读取公告板');
  const data = asObject(raw, '公告板');
  return {
    type: 'note',
    data,
    links: { workspace: { ref: WORKSPACE_REF, text: '当前小屋目录' } }
  };
}

async function readTask(address, ctx) {
  const parsed = parseTask(address);
  if (!parsed) throw failure('任务地址格式无效', 'OBJECT_INVALID_REF');
  const raw = await callSource(ctx, LIST_SOURCE, taskArguments(parsed), '读取任务列表');
  const data = asObject(raw, '任务列表');
  return { type: 'task', data, links: taskLinks(parsed.view, data) };
}

export async function resolve(address, _options, ctx) {
  if (typeof address !== 'string') throw failure('地址无效', 'OBJECT_INVALID_REF');
  if (!address) throw failure('地址为空', 'OBJECT_INVALID_REF');
  if (address === 'workspace=current') return readWorkspace(ctx);
  if (address === 'note=board') return readNote(ctx);
  if (address.startsWith('task=')) return readTask(address, ctx);
  throw failure('未知地址', 'OBJECT_INVALID_REF');
}
