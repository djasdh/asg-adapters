const REF_BASE = 'dockhold-c5361e22@';

const TOOLS = {
  list: 'dockhold_c5361e22_list_apps',
  status: 'dockhold_c5361e22_get_app_status',
  logs: 'dockhold_c5361e22_get_app_logs'
};

const AUTH_RE = /unauthor|forbidden|not signed in|sign[ -]?in|log[ -]?in|token|401|403/i;
const MISSING_RE = /not found|no such|does not exist|404/i;

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function responseText(res) {
  const content = res && Array.isArray(res.content) ? res.content : [];
  const chunks = [];
  for (const part of content) {
    if (part && typeof part.text === 'string' && part.text.length > 0) chunks.push(part.text);
  }
  return chunks.join('\n');
}

function payload(res) {
  if (res && res.structuredContent !== undefined && res.structuredContent !== null) {
    return res.structuredContent;
  }
  const content = res && Array.isArray(res.content) ? res.content : [];
  const chunks = [];
  for (const part of content) {
    if (part && typeof part.text === 'string' && part.text.length > 0) chunks.push(part.text);
  }
  const text = chunks.join('\n');
  if (!text) throw fail('UPSTREAM_INVALID_RESPONSE', 'Dockhold 返回了空响应');
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function classifyError(message) {
  if (AUTH_RE.test(message)) return 'OBJECT_AUTH_REQUIRED';
  if (MISSING_RE.test(message)) return 'OBJECT_NOT_FOUND';
  return 'UPSTREAM_ERROR';
}

async function call(ctx, source, args) {
  let res;
  try {
    res = await ctx.mcp.call(source, args);
  } catch (err) {
    throw fail('UPSTREAM_UNAVAILABLE', `调用 Dockhold 失败: ${err?.message || '未知错误'}`);
  }
  if (!res || res.isError !== true) return payload(res);
  const message = responseText(res) || 'Dockhold 工具返回错误';
  throw fail(classifyError(message), message);
}

function extractApps(data) {
  if (Array.isArray(data)) return data;
  if (data && typeof data === 'object') {
    for (const key of ['apps', 'items', 'applications', 'projects']) {
      if (Array.isArray(data[key])) return data[key];
    }
  }
  throw fail('UPSTREAM_INVALID_RESPONSE', '无法从 list_apps 结果中识别应用列表');
}

function normalizeApp(raw) {
  if (!raw || typeof raw !== 'object') {
    throw fail('UPSTREAM_INVALID_RESPONSE', '应用记录不是对象');
  }
  const rawId = raw.id ?? raw.app_id ?? raw.appId;
  const rawName = raw.name ?? raw.slug ?? raw.app_name;
  if ((typeof rawId !== 'string' && typeof rawId !== 'number') || String(rawId).length === 0) {
    throw fail('UPSTREAM_INVALID_RESPONSE', '应用记录缺少可用 id');
  }
  if (typeof rawName !== 'string' || rawName.length === 0) {
    throw fail('UPSTREAM_INVALID_RESPONSE', '应用记录缺少可用名称');
  }
  return { ...raw, id: String(rawId), name: rawName };
}

async function listApps(ctx) {
  const data = await call(ctx, TOOLS.list, {});
  return extractApps(data).map(normalizeApp);
}

async function findApp(ctx, name) {
  const apps = await listApps(ctx);
  const app = apps.find(item => item.name === name);
  if (!app) throw fail('OBJECT_NOT_FOUND', `未找到名为 ${name} 的 Dockhold 应用`);
  return app;
}

function projectRef(name) {
  return `${REF_BASE}project=${encodeURIComponent(name)}`;
}

function projectItem(app) {
  const detail = app.status ?? app.url ?? app.id;
  return { ref: projectRef(app.name), text: `${app.name} · ${detail}` };
}

function readName(address) {
  const match = /^(project|deployment|log)=(.+)$/.exec(address);
  if (!match) throw fail('OBJECT_INVALID_REF', `无法识别的 Dockhold 地址: ${address}`);
  let name;
  try {
    name = decodeURIComponent(match[2]);
  } catch {
    throw fail('OBJECT_INVALID_REF', `Dockhold 地址中的应用名编码无效: ${address}`);
  }
  if (!name) throw fail('OBJECT_INVALID_REF', 'Dockhold 地址中的应用名不能为空');
  return { kind: match[1], name };
}

function projectResult(app) {
  const encoded = encodeURIComponent(app.name);
  return {
    type: 'project',
    data: app,
    links: {
      deployment: { ref: `${REF_BASE}deployment=${encoded}`, text: `${app.name} 的当前部署状态` },
      log: { ref: `${REF_BASE}log=${encoded}`, text: `${app.name} 的最近运行日志` }
    }
  };
}

function deploymentResult(app, status) {
  const encoded = encodeURIComponent(app.name);
  return {
    type: 'deployment',
    data: { app: app.name, app_id: app.id, status },
    links: {
      project: { ref: projectRef(app.name), text: app.name },
      log: { ref: `${REF_BASE}log=${encoded}`, text: `${app.name} 的最近运行日志` }
    }
  };
}

function logResult(app, logs) {
  const encoded = encodeURIComponent(app.name);
  return {
    type: 'log',
    data: { app: app.name, app_id: app.id, logs },
    links: {
      project: { ref: projectRef(app.name), text: app.name },
      deployment: { ref: `${REF_BASE}deployment=${encoded}`, text: `${app.name} 的当前部署状态` }
    }
  };
}

async function readSingle(kind, name, ctx) {
  const app = await findApp(ctx, name);
  if (kind === 'project') return projectResult(app);
  const source = kind === 'deployment' ? TOOLS.status : TOOLS.logs;
  const data = await call(ctx, source, { app_id: app.id });
  return kind === 'deployment' ? deploymentResult(app, data) : logResult(app, data);
}

export async function resolve(address, _options, ctx) {
  if (address === 'projects') {
    const apps = await listApps(ctx);
    return { type: 'collection', data: { items: apps.map(projectItem) } };
  }
  const { kind, name } = readName(address);
  return readSingle(kind, name, ctx);
}
