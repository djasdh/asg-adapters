const ADAPTER_ID = 'planetscale-925fcd4a';

const SCHEMA_QUERY = [
  'SELECT table_schema, table_name, table_type',
  'FROM information_schema.tables',
  "WHERE table_schema NOT IN ('information_schema', 'pg_catalog', 'performance_schema', 'mysql', 'sys')",
  'ORDER BY table_schema, table_name',
].join(' ');

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  throw error;
}

function contentText(result) {
  const items = Array.isArray(result?.content) ? result.content : [];
  return items
    .filter((item) => item && item.type === 'text' && typeof item.text === 'string')
    .map((item) => item.text)
    .join('\n')
    .trim();
}

function classifyError(message) {
  if (/(authentication|unauthori[sz]ed|permission denied|forbidden|401|403)/i.test(message)) {
    return 'OBJECT_AUTH_REQUIRED';
  }
  if (/(not found|404)/i.test(message)) return 'OBJECT_NOT_FOUND';
  return undefined;
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

function resultData(result) {
  const text = contentText(result);
  if (result?.isError) {
    const message = text || '上游工具返回错误';
    fail(message, classifyError(message));
  }
  if (result?.structuredContent && typeof result.structuredContent === 'object') {
    return result.structuredContent;
  }
  if (!text) fail('上游返回空响应', 'OBJECT_NOT_FOUND');
  if (/^Error:/i.test(text)) fail(text, classifyError(text));
  return parseJson(text);
}

async function callRead(ctx, tool, args) {
  const result = await ctx.mcp.call(tool, args);
  return resultData(result);
}

function decodePart(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    fail('地址包含无效的百分号编码', 'OBJECT_INVALID_REF');
  }
}

function parseAddress(address) {
  const match = /^(branch|database|schema)=([^/]+)\/([^/]+)\/([^/]+)$/.exec(address);
  if (!match) fail('未知地址', 'OBJECT_INVALID_REF');
  const [organization, database, branch] = match.slice(2).map(decodePart);
  if (!organization || !database || !branch) {
    fail('组织、数据库和分支名称不能为空', 'OBJECT_INVALID_REF');
  }
  return { type: match[1], organization, database, branch };
}

function objectRef(type, params) {
  const path = [params.organization, params.database, params.branch]
    .map((part) => encodeURIComponent(part))
    .join('/');
  return `${ADAPTER_ID}@${type}=${path}`;
}

function branchLink(params) {
  return {
    ref: objectRef('branch', params),
    text: '查看该分支的基础设施指标摘要',
  };
}

function databaseLink(params) {
  return {
    ref: objectRef('database', params),
    text: '查看该分支的查询性能洞察',
  };
}

function schemaLink(params) {
  return {
    ref: objectRef('schema', params),
    text: '查看该分支的表结构目录',
  };
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

async function readBranch(params, ctx) {
  const data = await callRead(ctx, 'get_branch_metrics', {
    organization: params.organization,
    database: params.database,
    branch: params.branch,
    view: 'summary',
  });
  if (!isRecord(data)) fail('分支指标响应格式异常');
  return {
    type: 'branch',
    data,
    links: { database: databaseLink(params) },
  };
}

async function readDatabase(params, ctx) {
  const data = await callRead(ctx, 'get_insights', {
    organization: params.organization,
    database: params.database,
    branch: params.branch,
    sort_by: 'all',
  });
  if (!isRecord(data)) fail('查询洞察响应格式异常');
  return {
    type: 'database',
    data,
    links: {
      branch: branchLink(params),
      schema: schemaLink(params),
    },
  };
}

async function readSchema(params, ctx) {
  const raw = await callRead(ctx, 'execute_read_query', {
    organization: params.organization,
    database: params.database,
    branch: params.branch,
    query: SCHEMA_QUERY,
    use_replica: true,
  });
  const identity = {
    organization: params.organization,
    database: params.database,
    branch: params.branch,
  };
  const data = isRecord(raw) ? { ...raw, ...identity } : { result: raw, ...identity };
  return {
    type: 'schema',
    data,
    links: {
      branch: branchLink(params),
      database: databaseLink(params),
    },
  };
}

export async function resolve(address, options, ctx) {
  const params = parseAddress(address);
  if (params.type === 'branch') return readBranch(params, ctx);
  if (params.type === 'database') return readDatabase(params, ctx);
  return readSchema(params, ctx);
}
