const ADAPTER_ID = 'beycom-onetool-5c782c8e';
const SOURCES = {
  models: 'beycom_models',
  dbSchema: 'beycom_db_schema',
  dbSample: 'beycom_db_sample',
  fileRead: 'beycom_file_read'
};
const MODEL_ARRAY_KEYS = ['models', 'data', 'results', 'items'];
const NESTED_KEYS = ['result', 'response', 'payload'];

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function invalid(message = '未知地址') {
  return fail('OBJECT_INVALID_REF', message);
}

function isRecord(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function safeDecode(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function textOf(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  return content
    .map(part => (typeof part?.text === 'string' ? part.text : ''))
    .join('\n')
    .trim();
}

function parsePayload(result) {
  if (result?.isError) {
    throw fail('OBJECT_READ_FAILED', textOf(result) || '上游读取失败');
  }
  const structured = result?.structuredContent;
  if (structured !== undefined && structured !== null) return structured;
  const text = textOf(result);
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function classify(message) {
  const text = String(message || '').toLowerCase();
  if (/not found|no such|does not exist|unknown table|不存在|找不到/.test(text)) {
    return 'OBJECT_NOT_FOUND';
  }
  if (/permission|denied|auth|unauthor|credential|password|forbidden|not allowed|outside|拒绝|权限/.test(text)) {
    return 'OBJECT_AUTH_REQUIRED';
  }
  return 'OBJECT_READ_FAILED';
}

async function callPayload(ctx, source, args) {
  let result;
  try {
    result = await ctx.mcp.call(source, args);
  } catch (error) {
    throw fail('OBJECT_READ_FAILED', error?.message || '上游调用失败');
  }
  return parsePayload(result);
}

async function readPayload(ctx, source, args) {
  try {
    return await callPayload(ctx, source, args);
  } catch (error) {
    const code = error?.code && error.code !== 'OBJECT_READ_FAILED'
      ? error.code
      : classify(error?.message);
    throw fail(code, error?.message || '上游读取失败');
  }
}

function firstArray(record, keys) {
  for (const key of keys) {
    if (Array.isArray(record[key])) return record[key];
  }
  return null;
}

function firstRecord(record, keys) {
  for (const key of keys) {
    if (isRecord(record[key])) return record[key];
  }
  return null;
}

function candidates(payload) {
  if (Array.isArray(payload)) return payload;
  if (!isRecord(payload)) return [];
  const direct = firstArray(payload, MODEL_ARRAY_KEYS);
  if (direct) return direct;
  const nested = firstRecord(payload, NESTED_KEYS);
  return nested ? candidates(nested) : [];
}

function modelIdOf(item) {
  const value = isRecord(item) ? (item.id ?? item.model ?? item.slug) : item;
  return typeof value === 'string' ? value.trim() : '';
}

function modelRecord(item) {
  const id = modelIdOf(item);
  if (!id) return null;
  if (typeof item === 'string') return { id, name: id };
  const name = typeof item.name === 'string' ? item.name : id;
  return { ...item, id, name: name.trim() || id };
}

function modelArgs(query, id, limit) {
  const provider = id.includes('/') ? id.split('/')[0] : '';
  const args = { query, limit };
  if (provider) args.provider = provider;
  return args;
}

async function loadModels(args, ctx) {
  const payload = await readPayload(ctx, SOURCES.models, args);
  return candidates(payload).map(modelRecord).filter(Boolean);
}

function findExact(models, id) {
  return models.find(model => model.id === id) || null;
}

async function findModel(id, ctx) {
  const first = await loadModels(modelArgs(id, id, 50), ctx);
  let hit = findExact(first, id);
  if (hit) return hit;
  const slash = id.indexOf('/');
  if (slash > 0) {
    const second = await loadModels(modelArgs(id.slice(slash + 1), id, 50), ctx);
    hit = findExact(second, id);
    if (hit) return hit;
  }
  throw fail('OBJECT_NOT_FOUND', `未找到模型：${id}`);
}

async function readModel(address, ctx) {
  const id = safeDecode(address.slice('model='.length)).trim();
  if (!id) throw invalid('模型 ID 不能为空');
  const model = await findModel(id, ctx);
  return { type: 'model', data: model };
}

function databaseText(raw) {
  return raw.includes('://') ? raw : safeDecode(raw);
}

function parseDatabaseAddress(address) {
  const decoded = databaseText(address.slice('database='.length));
  const cut = decoded.lastIndexOf('#');
  if (cut <= 0 || cut === decoded.length - 1) {
    throw invalid('database 地址应为 <db_url>#<table>');
  }
  const table = decoded.slice(cut + 1).trim();
  if (!table) throw invalid('表名不能为空');
  return { dbUrl: decoded.slice(0, cut), table };
}

async function readDatabase(address, ctx) {
  const info = parseDatabaseAddress(address);
  const schema = await readPayload(ctx, SOURCES.dbSchema, {
    table_names: [info.table],
    db_url: info.dbUrl
  });
  const sample = await readPayload(ctx, SOURCES.dbSample, {
    table: info.table,
    db_url: info.dbUrl,
    limit: 10
  });
  return { type: 'database', data: { table: info.table, schema, sample } };
}

function fileData(path, payload) {
  if (typeof payload === 'string') return { path, content: payload };
  if (!isRecord(payload)) {
    const content = payload === null || payload === undefined ? '' : JSON.stringify(payload);
    return { path, content };
  }
  const data = {
    ...payload,
    path: typeof payload.path === 'string' && payload.path ? payload.path : path
  };
  if (data.content === undefined) {
    data.content = typeof payload.text === 'string' ? payload.text : JSON.stringify(payload);
  }
  return data;
}

async function readFile(address, ctx) {
  const path = safeDecode(address.slice('file='.length)).trim();
  if (!path) throw invalid('文件路径不能为空');
  const payload = await readPayload(ctx, SOURCES.fileRead, { path });
  return { type: 'file', data: fileData(path, payload) };
}

export async function resolve(address, options = {}, ctx) {
  if (options?.signal?.aborted) throw fail('OBJECT_READ_FAILED', '读取已取消');
  if (typeof address !== 'string') throw invalid();
  if (address.startsWith('model=')) return readModel(address, ctx);
  if (address.startsWith('database=')) return readDatabase(address, ctx);
  if (address.startsWith('file=')) return readFile(address, ctx);
  throw invalid();
}

function oneLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function recallLimit(options) {
  const value = Number(options?.recallLimit);
  if (!Number.isFinite(value) || value <= 0) return 10;
  return Math.min(Math.floor(value), 50);
}

function modelRef(id) {
  return 'model=' + id.split('/').map(encodeURIComponent).join('/');
}

function modelLine(model) {
  const parts = [];
  if (model.name && model.name !== model.id) parts.push(model.name);
  parts.push(model.id);
  if (model.context_length) parts.push(`上下文 ${model.context_length}`);
  return oneLine(parts.join(' · '));
}

export const engine = {
  id: 'gateway.search:beycom-onetool-5c782c8e',
  group: 'gateway.search',
  name: 'beycom-onetool-5c782c8e',
  displayName: 'OpenRouter 模型',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: ['claude sonnet', 'gpt-4o-mini', 'gemini flash']
  }],
  runtime: {
    kind: 'search',
    async search(query, options = {}, ctx) {
      const started = Date.now();
      const q = oneLine(query);
      if (!q) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: '查询不能为空' }
        };
      }
      try {
        const limit = recallLimit(options);
        const payload = await callPayload(ctx, SOURCES.models, { query: q, limit });
        const models = candidates(payload).map(modelRecord).filter(Boolean);
        const results = models.slice(0, limit).map(model => ({
          ref: modelRef(model.id),
          text: modelLine(model)
        }));
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: error?.message || '上游搜索失败' }
        };
      }
    }
  }
};
