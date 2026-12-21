const ADAPTER_ID = 'sealedin-private-ai-uncensored-ablit-92d6ed13';
const ENGINE_NAME = 'sealedin';
const DOC_TOPICS = new Set(['agents', 'api', 'privacy', 'trust', 'models', 'uncensored', 'abliterated']);
const DOC_PAGE_LENGTH = 12000;
const MODEL_ID_RE = /^[^\s@]{1,300}$/;

function codedError(message, code) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function invalidRef(message) {
  return codedError(message, 'OBJECT_INVALID_REF');
}

function unavailable(message) {
  return codedError(message, 'OBJECT_UNAVAILABLE');
}

function notFound(message) {
  return codedError(message, 'OBJECT_NOT_FOUND');
}

function badData(message) {
  throw unavailable(message);
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function oneLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function firstText(content) {
  if (!Array.isArray(content)) return '';
  const item = content.find(entry => typeof entry?.text === 'string' && entry.text.trim().length > 0);
  return item?.text ?? '';
}

function toolError(result) {
  const message = oneLine(firstText(result?.content)) || '上游工具返回错误';
  if (/unknown public model id/i.test(message)) return notFound(`未找到指定模型：${message}`);
  return unavailable(`上游读取失败：${message}`);
}

function readResult(result) {
  if (!result) throw unavailable('上游无响应');
  if (result.isError) throw toolError(result);
  if (isObject(result.structuredContent)) return result.structuredContent;
  const text = firstText(result.content);
  if (!text) throw unavailable('上游未返回可解析数据');
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw unavailable('上游返回了无效 JSON');
  }
  if (!isObject(data)) throw unavailable('上游返回结构无效');
  return data;
}

function safeMessage(error) {
  if (error && typeof error.message === 'string' && error.message) return oneLine(error.message);
  return oneLine(error);
}

function isPrice(value) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0;
}

function isPositiveInt(value) {
  return Number.isInteger(value) && value > 0;
}

function checkModelBase(model, id) {
  if (!isObject(model)) badData('模型数据格式无效');
  if (model.id !== id) badData('模型 ID 与请求不一致');
  if (typeof model.name !== 'string') badData('模型名称缺失');
  if (typeof model.provider !== 'string') badData('模型提供方缺失');
  if (typeof model.upstream_id !== 'string') badData('模型上游标识缺失');
}

function checkModelNumbers(model) {
  if (!isPrice(model.input_usd_per_mtok)) badData('模型输入价格无效');
  if (!isPrice(model.output_usd_per_mtok)) badData('模型输出价格无效');
  if (!isPositiveInt(model.max_input_tokens)) badData('模型输入上限无效');
  if (!isPositiveInt(model.max_output_tokens)) badData('模型输出上限无效');
}

function validMember(member) {
  return isObject(member) && typeof member.provider === 'string' && typeof member.upstream_id === 'string';
}

function checkMembers(model) {
  if (model.members === undefined) return;
  if (!Array.isArray(model.members)) badData('路由成员格式无效');
  if (!model.members.every(validMember)) badData('路由成员字段无效');
}

function checkRouteFields(model) {
  if (typeof model.has_abliterated_route !== 'boolean') badData('路由标记缺失');
  if (typeof model.route_note !== 'string') badData('路由说明缺失');
  if (typeof model.verification !== 'string') badData('验证说明缺失');
}

async function fetchModel(id, ctx) {
  const result = await ctx.mcp.call('sealedin_get_model', { model: id });
  const model = readResult(result);
  checkModelBase(model, id);
  checkModelNumbers(model);
  checkMembers(model);
  checkRouteFields(model);
  return model;
}

function refOf(type, value) {
  return `${ADAPTER_ID}@${type}=${value}`;
}

function linkModel(model) {
  return { ref: refOf('model', model.id), text: `${model.name} 模型详情` };
}

function linkPrice(model) {
  return { ref: refOf('price', model.id), text: `${model.name} 当前价格` };
}

function linkRoute(model) {
  return { ref: refOf('route', model.id), text: `${model.name} 上游路由` };
}

function modelObject(model) {
  return {
    type: 'model',
    data: model,
    links: {
      price: linkPrice(model),
      route: linkRoute(model)
    }
  };
}

function priceObject(model) {
  return {
    type: 'price',
    data: {
      model_id: model.id,
      name: model.name,
      provider: model.provider,
      input_usd_per_mtok: Number(model.input_usd_per_mtok),
      output_usd_per_mtok: Number(model.output_usd_per_mtok),
      currency: 'USD',
      unit: 'per_million_tokens'
    },
    links: {
      model: linkModel(model),
      route: linkRoute(model)
    }
  };
}

function normalizeMembers(model) {
  if (!Array.isArray(model.members)) return [];
  return model.members.map(member => ({
    provider: member.provider,
    upstream_id: member.upstream_id
  }));
}

function routeObject(model) {
  return {
    type: 'route',
    data: {
      model_id: model.id,
      provider: model.provider,
      upstream_id: model.upstream_id,
      has_abliterated_route: model.has_abliterated_route,
      route_note: model.route_note,
      verification: model.verification,
      members: normalizeMembers(model)
    },
    links: {
      model: linkModel(model),
      price: linkPrice(model)
    }
  };
}

async function resolveModelKind(kind, id, ctx) {
  if (!MODEL_ID_RE.test(id)) throw invalidRef('模型 ID 格式无效');
  const model = await fetchModel(id, ctx);
  if (kind === 'model') return modelObject(model);
  if (kind === 'price') return priceObject(model);
  return routeObject(model);
}

function parseDocumentAddress(value) {
  const match = /^([a-z]+)(?:;offset=(\d+))?$/.exec(value);
  if (!match) throw invalidRef('文档地址格式无效');
  if (!DOC_TOPICS.has(match[1])) throw invalidRef('未知文档主题');
  if (match[2] === undefined) return { topic: match[1], offset: 0 };
  const offset = Number(match[2]);
  if (!Number.isSafeInteger(offset)) throw invalidRef('文档分页偏移无效');
  return { topic: match[1], offset };
}

function checkDocument(data) {
  if (typeof data.url !== 'string') badData('文档 URL 缺失');
  if (typeof data.text !== 'string') badData('文档正文缺失');
  if (data.next_offset !== null && !Number.isSafeInteger(data.next_offset)) badData('文档分页信息无效');
}

async function resolveDocument(value, ctx) {
  const address = parseDocumentAddress(value);
  const result = await ctx.mcp.call('sealedin_read_docs', {
    topic: address.topic,
    offset: address.offset,
    length: DOC_PAGE_LENGTH
  });
  const data = readResult(result);
  checkDocument(data);
  const out = {
    type: 'document',
    data: {
      topic: address.topic,
      url: data.url,
      offset: address.offset,
      text: data.text,
      next_offset: data.next_offset
    }
  };
  if (data.next_offset !== null) {
    out.links = {
      next: {
        ref: `${ADAPTER_ID}@document=${address.topic};offset=${data.next_offset}`,
        text: '下一页文档'
      }
    };
  }
  return out;
}

export async function resolve(address, options, ctx) {
  const target = typeof address === 'string' ? address : '';
  const match = /^(model|price|route|document)=(.+)$/.exec(target);
  if (!match) throw invalidRef('对象地址格式无效');
  try {
    if (match[1] === 'document') return await resolveDocument(match[2], ctx);
    return await resolveModelKind(match[1], match[2], ctx);
  } catch (error) {
    if (error && typeof error.code === 'string') throw error;
    throw unavailable(`读取上游失败：${safeMessage(error)}`);
  }
}

function priceText(value) {
  const number = Number(value);
  if (Number.isFinite(number)) return String(number);
  return oneLine(value ?? '未知');
}

function modelCandidate(model) {
  if (!isObject(model)) return null;
  if (typeof model.id !== 'string' || !MODEL_ID_RE.test(model.id)) return null;
  const name = oneLine(model.name ?? '');
  const context = oneLine(model.max_input_tokens ?? '未知');
  const input = priceText(model.input_usd_per_mtok);
  const output = priceText(model.output_usd_per_mtok);
  const text = oneLine(`${model.id} | ${name} | 输入 $${input}/百万 tokens | 输出 $${output}/百万 tokens | 上下文 ${context}`);
  return { ref: refOf('model', model.id), text };
}

async function searchModels(query, limit, ctx) {
  const result = await ctx.mcp.call('sealedin_list_models', {
    query: query.slice(0, 100),
    offset: 0,
    limit
  });
  const data = readResult(result);
  const models = Array.isArray(data.models) ? data.models : [];
  return models.map(modelCandidate).filter(Boolean);
}

async function searchDocs(query, limit, ctx) {
  if (query.length < 2) return [];
  const result = await ctx.mcp.call('sealedin_search_docs', { query: query.slice(0, 200) });
  const data = readResult(result);
  const matches = Array.isArray(data.matches) ? data.matches : [];
  const seen = new Set();
  const out = [];
  for (const match of matches) {
    if (!isObject(match)) continue;
    if (!DOC_TOPICS.has(match.topic)) continue;
    if (seen.has(match.topic)) continue;
    seen.add(match.topic);
    out.push({
      ref: refOf('document', match.topic),
      text: oneLine(`${match.topic}: ${match.excerpt ?? ''}`)
    });
    if (out.length >= limit) break;
  }
  return out;
}

function errorText(settled) {
  const failed = settled.find(item => item.status === 'rejected');
  const reason = failed?.reason;
  return oneLine(reason?.message || reason || '上游搜索失败');
}

async function runSearch(query, limit, ctx) {
  const calls = [
    searchModels(query, Math.min(limit, 100), ctx),
    searchDocs(query, Math.min(limit, 8), ctx)
  ];
  const settled = await Promise.allSettled(calls);
  const ok = settled.filter(item => item.status === 'fulfilled');
  if (ok.length === 0) throw new Error(errorText(settled));
  return ok.flatMap(item => item.value).slice(0, limit);
}

function clampLimit(options) {
  const value = Number(options?.recallLimit);
  if (!Number.isFinite(value)) return 10;
  if (value < 1) return 1;
  return Math.min(Math.floor(value), 50);
}

export const engine = {
  id: `gateway.search:${ENGINE_NAME}`,
  group: 'gateway.search',
  name: ENGINE_NAME,
  displayName: 'SealedIn 模型与官方文档',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['Gemma', 'Kimi', 'privacy']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      const text = typeof query === 'string' ? query.trim() : '';
      if (!text) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'invalid', message: '查询不能为空' }
        };
      }
      const limit = clampLimit(options);
      try {
        const results = await runSearch(text, limit, ctx);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: safeMessage(error) || '搜索失败' }
        };
      }
    }
  }
};
