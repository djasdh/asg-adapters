const ADAPTER_ID = 'haryai-029c5200';
const PREFIX = `${ADAPTER_ID}@`;
const MODEL_KEY_FIELDS = [
  'title',
  'displayName',
  'display_name',
  'name',
  'label',
  'model',
  'model_name',
  'modelName',
  'model_id',
  'modelId',
  'id',
  'slug',
  'key',
];

function adapterError(message, code) {
  return Object.assign(new Error(message), { code });
}

function invalidRef(message = '无法解析 HaryAI 地址') {
  return adapterError(message, 'OBJECT_INVALID_REF');
}

function parseRef(address) {
  if (typeof address !== 'string' || !address.startsWith(PREFIX)) throw invalidRef();
  const body = address.slice(PREFIX.length);
  const match = /^(price|video)=(.+)$/.exec(body);
  if (!match) throw invalidRef('HaryAI 地址应形如 price=<模型> 或 video=<视频ID>');
  let key;
  try {
    key = decodeURIComponent(match[2]);
  } catch {
    throw invalidRef('地址中的 URL 编码无效');
  }
  if (!key) throw invalidRef('地址键不能为空');
  return match[1] === 'price' ? { type: 'price', key } : { type: 'video', id: key };
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function messageOf(res) {
  const content = Array.isArray(res?.content) ? res.content : [];
  return content
    .filter(part => part && part.type === 'text' && typeof part.text === 'string')
    .map(part => part.text)
    .join('\n')
    .trim();
}

function classify(message, fallback = 'OBJECT_UPSTREAM_ERROR') {
  if (/unauthori[sz]ed|authentication|oauth|\b401\b|sign[ -]?in|not logged|登录|授权/i.test(message)) {
    return 'OBJECT_AUTH_REQUIRED';
  }
  if (/not found|no such|does not exist|\b404\b/i.test(message)) {
    return 'OBJECT_NOT_FOUND';
  }
  return fallback;
}

function upstreamError(message, fallback) {
  const text = (message || 'HaryAI 上游调用失败').slice(0, 500);
  return adapterError(text, classify(text, fallback));
}

function payloadOf(res) {
  if (res?.isError) throw upstreamError(messageOf(res));
  if (res && res.structuredContent !== undefined && res.structuredContent !== null) {
    return res.structuredContent;
  }
  const text = messageOf(res);
  if (!text) throw upstreamError('HaryAI 返回了空响应');
  try {
    return JSON.parse(text);
  } catch {
    throw upstreamError('HaryAI 返回了无法解析的响应');
  }
}

function findModels(payload) {
  if (Array.isArray(payload)) return payload.filter(isRecord);
  if (!isRecord(payload)) return null;
  for (const key of ['models', 'items', 'results', 'data']) {
    const value = payload[key];
    if (Array.isArray(value)) return value.filter(isRecord);
    if (isRecord(value) && key === 'data') return findModels(value);
  }
  return null;
}

function modelLabels(model) {
  const labels = [];
  for (const field of MODEL_KEY_FIELDS) {
    const value = model[field];
    if (typeof value === 'string' || typeof value === 'number') {
      const text = String(value).trim();
      if (text) labels.push(text);
    }
  }
  return labels;
}

function findModel(models, key) {
  const wanted = key.toLowerCase();
  return models.find(model => modelLabels(model).some(label => label.toLowerCase() === wanted));
}

async function resolvePrice(key, ctx) {
  const res = await ctx.mcp.call('list_models', {});
  const models = findModels(payloadOf(res));
  if (!models) throw upstreamError('HaryAI 模型列表格式无法识别');
  const model = findModel(models, key);
  if (!model) throw adapterError(`未在 HaryAI 模型列表中找到：${key}`, 'OBJECT_NOT_FOUND');
  return { type: 'price', data: model };
}

function isArgumentError(message) {
  return /\binvalid\b.*\b(param|argument|request|input|type|value)\b|\brequired\b|\bmissing\b|unrecognized key|unknown (argument|parameter|field)/i.test(message);
}

async function resolveVideo(id, ctx) {
  // 上游文档未展示 get_video 的入参 Schema；先按 video_id 调用，仅在参数错误时回退到 id。
  const first = await ctx.mcp.call('get_video', { video_id: id });
  if (!first?.isError || !isArgumentError(messageOf(first))) {
    return { type: 'video', data: payloadOf(first) };
  }
  const second = await ctx.mcp.call('get_video', { id });
  return { type: 'video', data: payloadOf(second) };
}

export async function resolve(address, _options, ctx) {
  const ref = parseRef(address);
  if (ref.type === 'price') return resolvePrice(ref.key, ctx);
  return resolveVideo(ref.id, ctx);
}
