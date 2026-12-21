const ADAPTER_ID = 'taskade-327445c9';
const SOURCE = 'taskade_read_project_327445c9';

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function upstreamFail(message) {
  const text = String(message || 'Taskade 读取失败');
  if (/unauthor|forbidden|auth|api.?key|token|oauth|sign.?in|401|403/i.test(text)) {
    return fail('OBJECT_AUTH_REQUIRED', text);
  }
  if (/not.?found|404|does not exist/i.test(text)) {
    return fail('OBJECT_NOT_FOUND', text);
  }
  return fail('UPSTREAM_ERROR', text);
}

function resultText(result) {
  const blocks = Array.isArray(result?.content) ? result.content : [];
  return blocks
    .filter((block) => block && typeof block.text === 'string')
    .map((block) => block.text)
    .join('\n');
}

function decodeResult(result) {
  if (result?.isError) {
    throw upstreamFail(resultText(result));
  }
  if (result?.structuredContent !== undefined) {
    return result.structuredContent;
  }
  const text = resultText(result);
  if (!text) {
    throw fail('UPSTREAM_ERROR', 'Taskade 返回为空');
  }
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

async function readProject(projectId, ctx) {
  let result;
  try {
    result = await ctx.mcp.call(SOURCE, { projectId });
  } catch (error) {
    throw upstreamFail(error?.message);
  }
  return decodeResult(result);
}

function decodePart(raw, label) {
  let value;
  try {
    value = decodeURIComponent(raw);
  } catch {
    throw fail('OBJECT_INVALID_REF', `${label} 编码无效`);
  }
  if (!value || value.length > 256 || /[\u0000-\u001f\u007f]/.test(value)) {
    throw fail('OBJECT_INVALID_REF', `${label} 无效`);
  }
  return value;
}

function parseRef(address) {
  const projectMatch = /^project=([^/]+)$/.exec(address);
  if (projectMatch) {
    return {
      type: 'project',
      projectId: decodePart(projectMatch[1], '项目 ID')
    };
  }
  const taskMatch = /^task=([^/]+)\/([^/]+)$/.exec(address);
  if (taskMatch) {
    return {
      type: 'task',
      projectId: decodePart(taskMatch[1], '项目 ID'),
      taskId: decodePart(taskMatch[2], '任务 ID')
    };
  }
  throw fail('OBJECT_INVALID_REF', '未知的 Taskade 地址');
}

function unwrap(payload) {
  let node = payload;
  for (let depth = 0; depth < 4; depth += 1) {
    if (!isRecord(node)) {
      break;
    }
    const next = node.project ?? node.data ?? node.result;
    if (!isRecord(next)) {
      break;
    }
    node = next;
  }
  return node;
}

function projectData(payload, projectId) {
  if (typeof payload === 'string') {
    return { id: projectId, content: payload };
  }
  const node = unwrap(payload);
  if (isRecord(node) && Object.keys(node).length > 0) {
    return node;
  }
  throw fail('OBJECT_NOT_FOUND', `未读取到项目 ${projectId}`);
}

function looksTask(node) {
  return [
    'text',
    'title',
    'content',
    'name',
    'completed',
    'parentId',
    'parent_id',
    'dueDate',
    'assignees',
    'subtasks',
    'children'
  ].some((key) => key in node);
}

function sameId(node, id) {
  return ['id', '_id', 'taskId', 'task_id'].some(
    (key) => node[key] != null && String(node[key]) === id
  );
}

function pushChildren(stack, node) {
  for (const value of Object.values(node)) {
    if (value && typeof value === 'object') {
      stack.push(value);
    }
  }
}

function findTask(payload, taskId) {
  const stack = [payload];
  while (stack.length > 0) {
    const node = stack.pop();
    if (!isRecord(node)) {
      continue;
    }
    if (sameId(node, taskId) && looksTask(node)) {
      return node;
    }
    pushChildren(stack, node);
  }
  return null;
}

export async function resolve(address, _options, ctx) {
  const target = parseRef(address);
  const payload = await readProject(target.projectId, ctx);

  if (target.type === 'project') {
    return {
      type: 'project',
      data: projectData(payload, target.projectId)
    };
  }

  const task = findTask(payload, target.taskId);
  if (!task) {
    throw fail('OBJECT_NOT_FOUND', `项目中未找到任务 ${target.taskId}`);
  }
  return {
    type: 'task',
    data: task,
    links: {
      project: {
        ref: `${ADAPTER_ID}@project=${encodeURIComponent(target.projectId)}`
      }
    }
  };
}
