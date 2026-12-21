const ADAPTER = 'model-organism-zoo-moz-94a6a6e9';

function fail(code, message) {
  throw Object.assign(new Error(message), { code });
}

function isObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function firstText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  const block = content.find((item) => item && item.type === 'text' && typeof item.text === 'string');
  if (block) return block.text;
  if (typeof result?.error === 'string') return result.error;
  return '';
}

function parsePayload(result) {
  if (result?.structuredContent != null) return result.structuredContent;
  const text = firstText(result);
  if (!text) throw new Error('上游响应没有可解析内容');
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('上游响应不是 JSON');
  }
}

async function getOrganism(ctx, id) {
  const result = await ctx.mcp.call('get_organism', { id });
  if (result?.isError) {
    const message = firstText(result);
    if (/unknown organism/i.test(message)) return null;
    throw new Error(message || 'get_organism 调用失败');
  }
  const card = parsePayload(result);
  if (!isObject(card) || typeof card.id !== 'string') throw new Error('get_organism 返回的对象缺少 id');
  if (card.id !== id) throw new Error('get_organism 返回了不同的生物体 ID');
  return card;
}

function parseRef(address) {
  const match = /^(model|paper)=([^/]+)$/.exec(address);
  if (!match) fail('OBJECT_INVALID_REF', '未知地址，应为 model=<organism-id> 或 paper=<organism-id>');
  let id;
  try {
    id = decodeURIComponent(match[2]);
  } catch {
    fail('OBJECT_INVALID_REF', '对象 ID 的编码无效');
  }
  if (!id || id.length > 100) fail('OBJECT_INVALID_REF', '对象 ID 无效');
  return { type: match[1], id };
}

function paperUrl(card) {
  const raw = card?.links?.Paper;
  if (typeof raw !== 'string') return null;
  try {
    const url = new URL(raw);
    return url.protocol === 'http:' || url.protocol === 'https:' ? raw : null;
  } catch {
    return null;
  }
}

function modelRef(id) {
  return `${ADAPTER}@model=${encodeURIComponent(id)}`;
}

function paperRef(id) {
  return `${ADAPTER}@paper=${encodeURIComponent(id)}`;
}

function modelObject(card) {
  const links = {};
  if (paperUrl(card)) {
    links.paper = {
      ref: paperRef(card.id),
      text: `${card.name || card.id} 的主要论文`
    };
  }
  return { type: 'model', data: card, links };
}

function paperObject(card) {
  const url = paperUrl(card);
  if (!url) fail('OBJECT_NOT_FOUND', '该生物体条目没有记录主要论文');
  return {
    type: 'paper',
    data: {
      url,
      organism: {
        id: card.id,
        name: card.name ?? card.id,
        type: card.type ?? null
      },
      behavior: card.behavior ?? null,
      evidence: card.evidence ?? null,
      limitation: card.limitation ?? null,
      published: card.published ?? null
    },
    links: {
      model: {
        ref: modelRef(card.id),
        text: card.name || card.id
      }
    }
  };
}

export async function resolve(address, _options, ctx) {
  const target = parseRef(address);
  const card = await getOrganism(ctx, target.id);
  if (!card) fail('OBJECT_NOT_FOUND', `未找到对象 ${target.type}=${target.id}`);
  return target.type === 'model' ? modelObject(card) : paperObject(card);
}

function errorMessage(error) {
  if (error && typeof error.message === 'string' && error.message) return error.message.slice(0, 500);
  return '上游调用失败';
}

async function searchUpstream(ctx, query) {
  const result = await ctx.mcp.call('search_organisms', { q: query, view: 'records' });
  if (result?.isError) throw new Error(firstText(result) || 'search_organisms 调用失败');
  return parsePayload(result);
}

function isOrganismLike(node) {
  if (!isObject(node)) return false;
  if (typeof node.id !== 'string' || typeof node.name !== 'string') return false;
  if (Array.isArray(node.members)) return false;
  return node.type === 'LLM' || node.type === 'Swarm' || typeof node.behavior === 'string';
}

function takeOrganism(node, seen, out) {
  if (!isOrganismLike(node)) return false;
  if (!seen.has(node.id)) {
    seen.add(node.id);
    out.push(node);
  }
  return true;
}

function pushChildren(node, stack) {
  if (Array.isArray(node)) {
    for (const value of node) stack.push(value);
    return;
  }
  if (isObject(node)) {
    for (const value of Object.values(node)) stack.push(value);
  }
}

function seedNodes(root) {
  if (Array.isArray(root)) return root;
  if (!isObject(root)) return [root];
  for (const key of ['records', 'results', 'items', 'organisms']) {
    if (Array.isArray(root[key])) return root[key];
  }
  return [root];
}

function collectModels(root) {
  const out = [];
  const seen = new Set();
  const stack = seedNodes(root).slice();
  let steps = 0;
  while (stack.length > 0 && steps < 5000) {
    steps += 1;
    const node = stack.pop();
    if (!takeOrganism(node, seen, out)) pushChildren(node, stack);
  }
  return out;
}

function resultFromRecord(record) {
  if (typeof record.id !== 'string' || !record.id) return null;
  const parts = [record.name, record.type, record.behavior].filter(
    (value) => typeof value === 'string' && value.trim()
  );
  const text = parts.join(' · ').replace(/\s+/g, ' ').slice(0, 500);
  return { ref: modelRef(record.id), text: text || record.id };
}

function resultLimit(value) {
  if (!Number.isFinite(value) || value <= 0) return 20;
  return Math.floor(value);
}

export const engine = {
  id: 'gateway.search:moz',
  group: 'gateway.search',
  name: 'moz',
  displayName: 'MOZ 模型与行为搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['alignment faking', 'sycophancy', 'animal welfare']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const startedAt = Date.now();
      try {
        const text = typeof query === 'string' ? query.trim() : '';
        if (!text) {
          return {
            ok: false,
            latencyMs: Date.now() - startedAt,
            error: { kind: 'api', message: '查询不能为空' }
          };
        }
        const payload = await searchUpstream(ctx, text);
        const limit = resultLimit(options?.recallLimit);
        const results = collectModels(payload)
          .map(resultFromRecord)
          .filter(Boolean)
          .slice(0, limit);
        return { ok: true, latencyMs: Date.now() - startedAt, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - startedAt,
          error: { kind: 'api', message: errorMessage(error) }
        };
      }
    }
  }
};
