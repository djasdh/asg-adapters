const ADAPTER_ID = 'pleosa-6899c471';
const CAP_RE = /^[a-z0-9][a-z0-9_-]*$/;

function objectError(message, code) {
  return Object.assign(new Error(message), code ? { code } : {});
}

function parseResult(result) {
  if (result.structuredContent !== undefined) return result.structuredContent;
  const text = result.content?.[0]?.text;
  if (typeof text !== 'string') throw new Error('上游返回内容无法解析');
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('上游返回内容不是有效 JSON');
  }
}

function upstreamError(result) {
  const raw = result.content?.map((part) => part.text).filter(Boolean).join(' ') || '';
  let detail = {};
  try {
    detail = raw ? JSON.parse(raw) : {};
  } catch {
    detail = {};
  }
  const code = detail.code ?? detail.error?.code;
  const status = detail.http_status ?? result.http_status;
  const message = detail.message ?? detail.error?.message ?? (typeof detail.error === 'string' ? detail.error : raw) ?? '上游调用失败';
  if (status === 401 || status === 403 || code === 'unauthorized' || code === 'plan_required') {
    return objectError(`Pleosa 需要有效 API 密钥或符合条件的账户：${message}`, 'OBJECT_AUTH_REQUIRED');
  }
  return objectError(`Pleosa 读取失败：${message}`);
}

async function callRead(ctx, tool, args) {
  const result = await ctx.mcp.call(tool, args);
  if (result.isError) throw upstreamError(result);
  return parseResult(result);
}

function capabilityArray(value) {
  if (Array.isArray(value)) return value;
  for (const key of ['capabilities', 'items', 'data']) {
    if (Array.isArray(value?.[key])) return value[key];
  }
  throw new Error('Pleosa 能力列表格式无法识别');
}

async function listCapabilities(ctx) {
  return capabilityArray(await callRead(ctx, 'list_capabilities', {}));
}

function capabilityId(item) {
  const id = item?.id ?? item?.capability ?? item?.capability_id;
  return typeof id === 'string' && CAP_RE.test(id) ? id : null;
}

function capabilityRef(id) {
  return `${ADAPTER_ID}@capability=${id}`;
}

function capabilityLabel(item, id) {
  const name = item?.name ?? item?.title ?? '';
  const price = item?.price_credits ?? item?.price ?? item?.credits;
  return [id, name, price === undefined ? '' : `${price} credits`].filter(Boolean).join(' · ');
}

function singleLine(value, max = 400) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

async function resolveCapability(id, ctx) {
  const items = await listCapabilities(ctx);
  const found = items.find((item) => capabilityId(item) === id);
  if (!found) throw objectError(`未找到能力：${id}`, 'OBJECT_NOT_FOUND');
  return {
    type: 'capability',
    data: found,
    links: {
      collection: { ref: `${ADAPTER_ID}@collection=capabilities`, text: '全部能力' }
    }
  };
}

async function resolveCapabilities(ctx) {
  const items = await listCapabilities(ctx);
  const rows = items.map((item) => {
    const id = capabilityId(item);
    return id ? { ref: capabilityRef(id), text: singleLine(capabilityLabel(item, id), 200) } : null;
  }).filter(Boolean);
  return { type: 'collection', data: { items: rows } };
}

async function resolveAccount(ctx) {
  const data = await callRead(ctx, 'get_account', {});
  return {
    type: 'account',
    data,
    links: {
      capabilities: { ref: `${ADAPTER_ID}@collection=capabilities`, text: '可用生成能力' }
    }
  };
}

export async function resolve(address, { signal, version }, ctx) {
  if (address === 'account=me') return resolveAccount(ctx);
  if (address === 'collection=capabilities') return resolveCapabilities(ctx);
  const match = /^capability=([a-z0-9][a-z0-9_-]*)$/.exec(address);
  if (!match) throw objectError('未知地址', 'OBJECT_INVALID_REF');
  return resolveCapability(match[1], ctx);
}

function searchText(query, item, id) {
  const haystack = `${id} ${capabilityLabel(item, id)} ${JSON.stringify(item)}`.toLowerCase();
  return query.split(/\s+/).filter(Boolean).every((token) => haystack.includes(token));
}

export const engine = {
  id: 'gateway.search:pleosa-6899c471',
  group: 'gateway.search',
  name: 'pleosa-6899c471',
  displayName: 'Pleosa 能力搜索',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: ['storybook', 'text-to-image', 'video ad', 'voiceover']
  }],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      const normalized = String(query ?? '').trim().toLowerCase();
      if (!normalized) {
        return { ok: false, latencyMs: Date.now() - started, error: { kind: 'api', message: '搜索关键词不能为空' } };
      }
      try {
        const limit = Number.isInteger(options?.recallLimit) && options.recallLimit > 0 ? options.recallLimit : 20;
        const items = await listCapabilities(ctx);
        const results = [];
        for (const item of items) {
          const id = capabilityId(item);
          if (!id || !searchText(normalized, item, id)) continue;
          results.push({ ref: capabilityRef(id), text: singleLine(capabilityLabel(item, id)) });
          if (results.length >= limit) break;
        }
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return { ok: false, latencyMs: Date.now() - started, error: { kind: 'api', message: error.message || '搜索失败' } };
      }
    }
  }
};
