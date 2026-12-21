const ADAPTER_ID = 'rpg-story-toolkit-72a74af3';
const PREFIX = `${ADAPTER_ID}@`;

function fail(code, message) {
  throw Object.assign(new Error(message), { code });
}

function classify(message) {
  const text = String(message ?? '');
  if (/(sign in|unauthor|forbidden|oauth|token|expired|pro plan|upgrade|401|403)/i.test(text)) {
    return 'OBJECT_AUTH_REQUIRED';
  }
  if (/(no project|no document|no table|not found|couldn't load|doesn't exist|no longer exists)/i.test(text)) {
    return 'OBJECT_NOT_FOUND';
  }
  return 'OBJECT_READ_FAILED';
}

function textFrom(result) {
  if (typeof result === 'string') return result;
  if (!result || !Array.isArray(result.content)) return '';
  const block = result.content.find((item) => item && typeof item.text === 'string');
  return block ? block.text : '';
}

function resultText(result) {
  if (result && result.isError) {
    const message = textFrom(result) || '上游工具返回错误';
    fail(classify(message), message);
  }
  const structured = result && result.structuredContent;
  if (structured && typeof structured.text === 'string') return structured.text;
  const text = textFrom(result);
  if (!text) fail('OBJECT_READ_FAILED', '上游未返回可解析的文本结果');
  return text;
}

async function callTool(ctx, name, args) {
  const result = await ctx.mcp.call(name, args);
  return resultText(result);
}

function decodePart(raw, label) {
  let value;
  try {
    value = decodeURIComponent(raw);
  } catch {
    fail('OBJECT_INVALID_REF', `${label}不是有效的 URL 编码`);
  }
  if (!value.trim()) fail('OBJECT_INVALID_REF', `${label}不能为空`);
  return value;
}

function encodeRef(type, project, target) {
  const encodedProject = encodeURIComponent(project);
  if (type === 'project') return `${PREFIX}project=${encodedProject}`;
  return `${PREFIX}${type}=${encodedProject}/${encodeURIComponent(target)}`;
}

function projectLink(project) {
  return { project: { ref: encodeRef('project', project), text: project } };
}

function parseFields(raw) {
  if (!raw || !raw.trim()) return [];
  return raw.split(', ').map((part) => {
    const at = part.lastIndexOf(':');
    if (at < 0) return { label: part, type: '' };
    return { label: part.slice(0, at), type: part.slice(at + 1) };
  });
}

function parseDocumentLine(line, project) {
  const match = /^- (.+) \((\d+) words, (\d+) links\)$/.exec(line);
  if (!match) return { text: line.replace(/^- /, '') };
  const path = match[1];
  return {
    path,
    words: Number(match[2]),
    links: Number(match[3]),
    ref: encodeRef('document', project, path),
  };
}

function parseTableLine(line, project) {
  const match = /^- (.+?): (\d+) records\. Fields: (.*)$/.exec(line);
  if (!match) return { text: line.replace(/^- /, '') };
  const path = match[1];
  return {
    path,
    records: Number(match[2]),
    fields: parseFields(match[3]),
    ref: encodeRef('table', project, path),
  };
}

function parseConditionLine(line) {
  const match = /^- (.+?): (\d+) entries\. Fields: (.*)$/.exec(line);
  if (!match) return { text: line.replace(/^- /, '') };
  return {
    name: match[1],
    entries: Number(match[2]),
    fields: parseFields(match[3]),
  };
}

function collectSectionMarks(lines) {
  const marks = [];
  for (let i = 1; i < lines.length; i += 1) {
    const match = /^## (Documents|Tables|Conditions) \(\d+\)$/.exec(lines[i].trim());
    if (match) marks.push({ key: match[1].toLowerCase(), start: i + 1 });
  }
  return marks;
}

function parseOverview(text, project) {
  const lines = String(text).split(/\r?\n/);
  const first = lines[0] ?? '';
  const name = first.startsWith('# ') ? first.slice(2).trim() : '';
  const marks = collectSectionMarks(lines);
  const data = {
    project,
    name,
    documents: [],
    tables: [],
    conditions: [],
    worldMaps: [],
    overview: text,
  };
  const parsers = {
    documents: (line) => parseDocumentLine(line, project),
    tables: (line) => parseTableLine(line, project),
    conditions: parseConditionLine,
  };
  for (let i = 0; i < marks.length; i += 1) {
    const end = i + 1 < marks.length ? marks[i + 1].start - 1 : lines.length;
    const bullets = lines
      .slice(marks[i].start, end)
      .map((line) => line.trim())
      .filter((line) => line.startsWith('- '));
    data[marks[i].key] = bullets.map(parsers[marks[i].key]);
  }
  data.worldMaps = lines.map((line) => line.trim()).filter((line) => line.startsWith('World maps:'));
  return data;
}

function overviewLinks(data, project) {
  const links = projectLink(project);
  for (const doc of data.documents) {
    if (doc.ref) links[`document:${doc.path}`] = { ref: doc.ref, text: doc.path };
  }
  for (const table of data.tables) {
    if (table.ref) links[`table:${table.path}`] = { ref: table.ref, text: `${table.path}（${table.records} 条记录）` };
  }
  return links;
}

function parseDocumentText(text) {
  const newline = text.indexOf('\n');
  const firstLine = (newline >= 0 ? text.slice(0, newline) : text).trim();
  const match = /^Document: (.+) \(id ([^)]+)\)$/.exec(firstLine);
  if (!match) return null;
  let body = newline >= 0 ? text.slice(newline + 1) : '';
  body = body.replace(/^\r?\n/, '');
  if (body.trim() === '(empty)') body = '';
  return { path: match[1], id: match[2], markdown: body };
}

function norm(value) {
  return String(value ?? '').trim().toLowerCase();
}

function findTable(tables, target) {
  const wanted = norm(target);
  const byPath = tables.filter((table) => norm(table.path) === wanted);
  if (byPath.length === 1) return byPath[0];
  if (byPath.length > 1) return byPath;
  if (wanted.includes('/')) return null;
  const byName = tables.filter((table) => norm(table.path.split('/').pop()) === wanted);
  if (byName.length === 1) return byName[0];
  if (byName.length > 1) return byName;
  return null;
}

async function readProject(project, ctx) {
  const text = await callTool(ctx, 'get_overview', { project });
  if (!/^# /.test(text)) fail('OBJECT_READ_FAILED', '上游返回的项目概览格式无法识别');
  const data = parseOverview(text, project);
  return { type: 'project', data, links: overviewLinks(data, project) };
}

async function readDocument(project, document, ctx) {
  const text = await callTool(ctx, 'read_document', { project, document });
  const parsed = parseDocumentText(text);
  if (!parsed) fail('OBJECT_READ_FAILED', '上游返回的文档格式无法识别');
  const title = parsed.path.split('/').filter(Boolean).pop() || parsed.path;
  const data = {
    project,
    path: parsed.path,
    id: parsed.id,
    title,
    markdown: parsed.markdown,
  };
  return { type: 'document', data, links: projectLink(project) };
}

async function readTable(project, table, ctx) {
  const text = await callTool(ctx, 'get_overview', { project });
  if (!/^# /.test(text)) fail('OBJECT_READ_FAILED', '上游返回的项目概览格式无法识别');
  const data = parseOverview(text, project);
  const hit = findTable(data.tables, table);
  if (!hit) {
    fail('OBJECT_NOT_FOUND', `项目“${project}”中没有找到表格“${table}”。可先读取 project 对象的 tables 获取表格路径。`);
  }
  if (Array.isArray(hit)) {
    fail('OBJECT_NOT_FOUND', `表格名“${table}”在项目“${project}”中不唯一，请使用带文件夹的完整路径。`);
  }
  return {
    type: 'table',
    data: { project, name: hit.path, records: hit.records, fields: hit.fields },
    links: projectLink(project),
  };
}

async function route(address, ctx) {
  if (!address.startsWith(PREFIX)) fail('OBJECT_INVALID_REF', '未知地址：缺少适配器前缀');
  const body = address.slice(PREFIX.length);

  const projectMatch = /^project=([^/]+)$/.exec(body);
  if (projectMatch) {
    return readProject(decodePart(projectMatch[1], '项目'), ctx);
  }

  const childMatch = /^(document|table)=([^/]+)\/(.+)$/.exec(body);
  if (!childMatch) fail('OBJECT_INVALID_REF', '未知地址：应为 project=...、document=项目/文档 或 table=项目/表格');

  const project = decodePart(childMatch[2], '项目');
  const target = decodePart(childMatch[3], childMatch[1] === 'document' ? '文档' : '表格');
  if (childMatch[1] === 'document') return readDocument(project, target, ctx);
  return readTable(project, target, ctx);
}

export async function resolve(address, options, ctx) {
  try {
    return await route(String(address ?? ''), ctx);
  } catch (error) {
    if (error && typeof error.code === 'string' && error.code.startsWith('OBJECT_')) throw error;
    const message = error && error.message ? error.message : '读取失败';
    throw Object.assign(new Error(message), { code: classify(message) });
  }
}
