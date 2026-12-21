const ADAPTER = 'uswds-35c2e601';
const COMPONENT_RE = /^component=([a-z0-9]+(?:-[a-z0-9]+)*)$/;
const EXAMPLES_RE = /^component_examples=([a-z0-9]+(?:-[a-z0-9]+)*)$/;
const CATALOG_ADDRESS = 'component_catalog=all';
const ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const SOURCES = {
  list: 'uswds_35c2e601_list_components',
  api: 'uswds_35c2e601_get_component_api',
  styling: 'uswds_35c2e601_styling_guide',
  examples: 'uswds_35c2e601_list_examples',
  example: 'uswds_35c2e601_get_example',
};

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function isRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function textContent(result) {
  const content = result?.content;
  if (!Array.isArray(content)) return null;
  const item = content.find(entry => entry?.type === 'text' && typeof entry.text === 'string');
  return item ? item.text : null;
}

function parsePayload(result) {
  const structured = result?.structuredContent;
  if (isRecord(structured)) return structured;
  const text = textContent(result);
  if (typeof text !== 'string') return null;
  try {
    return JSON.parse(text);
  } catch {
    return { message: text };
  }
}

function errorMessage(data, tool) {
  if (typeof data?.error === 'string') return data.error;
  if (typeof data?.message === 'string') return data.message;
  return `${tool} 返回错误`;
}

function readResult(result, tool) {
  const data = parsePayload(result);
  if (result?.isError) {
    const message = errorMessage(data, tool);
    const code = /unknown/i.test(message) ? 'OBJECT_NOT_FOUND' : 'UPSTREAM_ERROR';
    throw fail(code, message);
  }
  if (!isRecord(data)) throw fail('UPSTREAM_ERROR', `${tool} 响应格式无效`);
  return data;
}

async function invoke(ctx, tool, args) {
  let result;
  try {
    result = await ctx.mcp.call(tool, args);
  } catch (cause) {
    const reason = cause?.message ?? String(cause);
    throw fail('UPSTREAM_ERROR', `调用 ${tool} 失败: ${reason}`);
  }
  return readResult(result, tool);
}

function matchId(pattern, address, label) {
  const match = pattern.exec(address);
  if (!match) throw fail('OBJECT_INVALID_REF', `无效的${label}地址: ${address}`);
  return match[1];
}

function oneLine(value) {
  return String(value).replace(/\s+/g, ' ').trim();
}

function componentRef(id) {
  return `${ADAPTER}@component=${id}`;
}

function examplesRef(id) {
  return `${ADAPTER}@component_examples=${id}`;
}

function componentIdOf(component) {
  return typeof component === 'string' ? component : component?.id;
}

function componentLabel(component, id) {
  if (typeof component === 'string') return id;
  const candidates = [component?.name, component?.title, component?.label];
  const label = candidates.find(value => typeof value === 'string' && value.trim());
  return label ? oneLine(label) : id;
}

function componentSearchText(component) {
  const fields = [
    componentIdOf(component),
    component?.name,
    component?.title,
    component?.label,
    component?.description,
    component?.summary,
  ];
  return fields.filter(value => typeof value === 'string').join(' ').toLowerCase();
}

function componentItem(component) {
  const id = componentIdOf(component);
  if (typeof id !== 'string' || !ID_RE.test(id)) return null;
  const label = componentLabel(component, id);
  return {
    ref: componentRef(id),
    text: label === id ? id : `${label} (${id})`,
  };
}

function exampleIds(listed) {
  if (!Array.isArray(listed.examples)) return [];
  return listed.examples
    .map(item => (typeof item === 'string' ? item : item?.id))
    .filter(id => typeof id === 'string' && id.length > 0);
}

async function resolveComponent(address, ctx) {
  const id = matchId(COMPONENT_RE, address, 'component');
  const [reference, styling] = await Promise.all([
    invoke(ctx, SOURCES.api, { component: id }),
    invoke(ctx, SOURCES.styling, { component: id }),
  ]);
  return {
    type: 'component',
    data: { id, reference, styling },
    links: {
      examples: {
        ref: examplesRef(id),
        text: `${id} 的渲染示例`,
      },
    },
  };
}

async function resolveExamples(address, ctx) {
  const id = matchId(EXAMPLES_RE, address, 'component_examples');
  const listed = await invoke(ctx, SOURCES.examples, { component: id });
  const ids = exampleIds(listed);
  const examples = await Promise.all(
    ids.map(exampleId => invoke(ctx, SOURCES.example, { component: id, exampleId })),
  );
  return {
    type: 'component_examples',
    data: { component: id, count: examples.length, examples },
    links: {
      component: {
        ref: componentRef(id),
        text: `${id} 组件参考`,
      },
    },
  };
}

async function resolveCatalog(address, ctx) {
  if (address !== CATALOG_ADDRESS) {
    throw fail('OBJECT_INVALID_REF', `无效的 component_catalog 地址: ${address}`);
  }
  const data = await invoke(ctx, SOURCES.list, {});
  const components = Array.isArray(data.components) ? data.components : [];
  return {
    type: 'collection',
    data: { items: components.map(componentItem).filter(Boolean) },
  };
}

export async function resolve(address, _options, ctx) {
  if (address.startsWith('component=')) return resolveComponent(address, ctx);
  if (address.startsWith('component_examples=')) return resolveExamples(address, ctx);
  if (address.startsWith('component_catalog=')) return resolveCatalog(address, ctx);
  throw fail('OBJECT_INVALID_REF', `未知地址: ${address}`);
}

function queryTokens(query) {
  return oneLine(query ?? '').toLowerCase().split(' ').filter(Boolean);
}

function recallLimit(options) {
  const raw = Number(options?.recallLimit);
  if (!Number.isFinite(raw) || raw <= 0) return 10;
  return Math.min(Math.floor(raw), 50);
}

function matchesQuery(component, tokens) {
  const text = componentSearchText(component);
  return tokens.length > 0 && tokens.every(token => text.includes(token));
}

function searchResult(component) {
  const id = componentIdOf(component);
  if (typeof id !== 'string' || !ID_RE.test(id)) return null;
  const label = componentLabel(component, id);
  const description = typeof component?.description === 'string'
    ? oneLine(component.description)
    : '';
  const title = label === id ? id : `${label} (${id})`;
  return {
    ref: componentRef(id),
    text: description ? `${title} - ${description}` : title,
  };
}

export const engine = {
  id: 'gateway.search:uswds-35c2e601',
  group: 'gateway.search',
  name: 'uswds-35c2e601',
  displayName: 'USWDS 组件目录搜索',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: ['accordion', 'button', 'navigation'],
  }],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const tokens = queryTokens(query);
        if (tokens.length === 0) {
          return {
            ok: false,
            latencyMs: Date.now() - started,
            error: { kind: 'api', message: '查询不能为空' },
          };
        }
        const data = await invoke(ctx, SOURCES.list, {});
        const components = Array.isArray(data.components) ? data.components : [];
        const results = components
          .filter(component => matchesQuery(component, tokens))
          .map(searchResult)
          .filter(Boolean)
          .slice(0, recallLimit(options));
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: error?.message ?? '搜索失败' },
        };
      }
    },
  },
};
