const ADAPTER_ID = 'citation-dialogue-fbb5b7db';
const PREFIX = ADAPTER_ID + '@';

const TOOL = Object.freeze({
  listGraphs: 'citation_dialogue_list_graphs',
  getGraph: 'citation_dialogue_get_graph',
  getPaper: 'citation_dialogue_get_paper',
  listCandidates: 'citation_dialogue_list_candidates'
});

function withCode(message, code) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function isRecord(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function cleanLine(value) {
  return String(value ?? '').replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim();
}

function errorMessage(value) {
  if (isRecord(value)) {
    if (Array.isArray(value.content)) {
      const texts = value.content
        .map(item => (isRecord(item) && typeof item.text === 'string' ? item.text : ''))
        .filter(Boolean);
      if (texts.length) return texts.join('\n');
    }
    if (typeof value.message === 'string' && value.message) return value.message;
  }
  return String(value ?? '上游读取失败');
}

function mapMessageToCode(message) {
  if (/AI 连接未启用|连接凭据已失效|Invalid local bridge configuration|Choose the mcp-connection|mcp-connection|未启用本机 AI 连接/.test(message)) {
    return 'OBJECT_AUTH_REQUIRED';
  }
  if (/论文不在当前图谱|请先在 Zotero 中打开文献对话图谱|不在当前图谱|已不存在/.test(message)) {
    return 'OBJECT_NOT_FOUND';
  }
  return '';
}

function adapterError(error) {
  if (isRecord(error) && typeof error.code === 'string' && error.code.startsWith('OBJECT_')) {
    return error;
  }
  const message = errorMessage(error);
  const code = mapMessageToCode(message);
  return code ? withCode(message, code) : new Error(message);
}

function parsePayload(result) {
  if (result?.isError) throw adapterError(new Error(errorMessage(result)));
  if (isRecord(result?.structuredContent)) return result.structuredContent;

  const content = Array.isArray(result?.content) ? result.content : [];
  const text = content
    .map(item => (isRecord(item) && typeof item.text === 'string' ? item.text : ''))
    .join('');
  if (!text) throw new Error('上游未返回可解析内容');
  let payload;
  try {
    payload = JSON.parse(text);
  } catch {
    throw new Error('上游返回内容不是 JSON');
  }
  if (!isRecord(payload)) throw new Error('上游返回内容不是对象');
  return payload;
}

async function callTool(ctx, tool, args) {
  let result;
  try {
    result = await ctx.mcp.call(tool, args);
  } catch (error) {
    throw adapterError(error);
  }
  return parsePayload(result);
}

function buildRef(graphId, paperId) {
  return PREFIX + 'citation=' + encodeURIComponent(graphId) + '/' + encodeURIComponent(paperId);
}

function parseAddress(address) {
  const match = /^citation=([^/]+)\/([^/]+)$/.exec(String(address ?? ''));
  if (!match) {
    throw withCode('未知地址，应为 citation=<graphId>/<encodedPaperId>', 'OBJECT_INVALID_REF');
  }
  let graphId;
  let paperId;
  try {
    graphId = decodeURIComponent(match[1]);
    paperId = decodeURIComponent(match[2]);
  } catch {
    throw withCode('地址编码无效', 'OBJECT_INVALID_REF');
  }
  if (!graphId || !paperId) {
    throw withCode('地址缺少图谱 ID 或论文 ID', 'OBJECT_INVALID_REF');
  }
  return { graphId, paperId };
}

function relationTo(edge, paperId) {
  if (!isRecord(edge)) return null;
  if (edge.source === paperId && edge.target !== paperId) {
    return { otherId: edge.target, relation: 'refs' };
  }
  if (edge.target === paperId && edge.source !== paperId) {
    return { otherId: edge.source, relation: 'cites' };
  }
  return null;
}

function buildLinks(graphId, paperId, neighbours) {
  const links = {};
  const counters = { refs: 0, cites: 0 };
  const list = Array.isArray(neighbours) ? neighbours : [];
  for (const edge of list) {
    const relation = relationTo(edge, paperId);
    if (!relation) continue;
    if (typeof relation.otherId !== 'string' || !relation.otherId) continue;
    counters[relation.relation] += 1;
    const key = relation.relation + '_' + counters[relation.relation];
    links[key] = {
      ref: buildRef(graphId, relation.otherId),
      text: relation.relation === 'refs'
        ? '已载入的参考文献：' + relation.otherId
        : '已载入的后续引用：' + relation.otherId
    };
  }
  return links;
}

export async function resolve(address, { signal, version }, ctx) {
  const { graphId, paperId } = parseAddress(address);
  let payload;
  try {
    payload = await callTool(ctx, TOOL.getPaper, { graph_id: graphId, paper_id: paperId });
  } catch (error) {
    throw adapterError(error);
  }
  if (!isRecord(payload.paper)) {
    throw withCode('上游未返回论文对象', 'OBJECT_NOT_FOUND');
  }
  const neighbours = Array.isArray(payload.neighbours) ? payload.neighbours : [];
  return {
    type: 'citation',
    data: {
      graph_id: graphId,
      paper_id: paperId,
      paper: payload.paper,
      neighbours,
      edgeDirection: payload.edgeDirection ?? 'citing -> cited'
    },
    links: buildLinks(graphId, paperId, neighbours)
  };
}

function idText(value) {
  if (typeof value === 'string' || typeof value === 'number') return String(value);
  return '';
}

async function activeGraphId(ctx) {
  const listed = await callTool(ctx, TOOL.listGraphs, {});
  const graphs = Array.isArray(listed.graphs) ? listed.graphs : [];
  if (graphs.length === 0) {
    throw withCode('当前没有打开的文献对话图谱', 'OBJECT_NOT_FOUND');
  }
  const only = graphs.length === 1 ? idText(graphs[0]?.id) : '';
  if (only) return only;

  const snapshot = await callTool(ctx, TOOL.getGraph, {});
  const graphId = idText(snapshot.graphID);
  if (!graphId) throw new Error('无法确定当前图谱 ID');
  return graphId;
}

function recallLimit(options) {
  const n = Number(options?.recallLimit);
  if (!Number.isFinite(n)) return 20;
  return Math.max(1, Math.min(100, Math.trunc(n)));
}

function authorsText(authors) {
  if (!Array.isArray(authors) || authors.length === 0) return '';
  const names = authors.map(cleanLine).filter(Boolean);
  if (names.length === 0) return '';
  return names.slice(0, 3).join(', ') + (names.length > 3 ? ' 等' : '');
}

function yearText(year) {
  if (typeof year === 'number' && Number.isFinite(year)) return String(year);
  if (typeof year === 'string') return cleanLine(year);
  return '';
}

function citationText(value) {
  if (Number.isFinite(value)) return '被引 ' + value;
  if (value === null) return '被引未知';
  return '';
}

function availabilityText(paper) {
  if (paper.local === true) {
    if (paper.hasLocalPDF === true) return '库内·有本地PDF';
    if (paper.hasLocalPDF === false) return '库内·无本地PDF';
    return '库内';
  }
  if (paper.local === false) return '库外';
  return '';
}

function doiText(paper) {
  return paper.doi ? 'DOI ' + cleanLine(paper.doi) : '';
}

function workIdText(paper) {
  return paper.workID ? cleanLine(paper.workID) : '';
}

function formatPaper(paper) {
  const parts = [
    cleanLine(paper.title) || '未命名论文',
    authorsText(paper.authors),
    yearText(paper.year),
    citationText(paper.citations),
    doiText(paper),
    availabilityText(paper),
    workIdText(paper)
  ].filter(Boolean);
  return parts.join(' · ');
}

export const engine = {
  id: 'gateway.search:' + ADAPTER_ID,
  group: 'gateway.search',
  name: ADAPTER_ID,
  displayName: '文献对话引文图谱',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['Absorptive Capacity', 'organizational learning', '10.2307/2393553']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const q = cleanLine(query);
        if (!q) throw new Error('搜索查询不能为空');

        const graphId = await activeGraphId(ctx);
        const payload = await callTool(ctx, TOOL.listCandidates, {
          graph_id: graphId,
          scope: 'all',
          sort: 'citations',
          query: q,
          offset: 0,
          limit: recallLimit(options)
        });

        const rows = Array.isArray(payload.papers) ? payload.papers : [];
        const results = [];
        for (const paper of rows) {
          if (!isRecord(paper) || typeof paper.id !== 'string' || !paper.id) continue;
          results.push({
            ref: buildRef(graphId, paper.id),
            text: formatPaper(paper)
          });
        }
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: cleanLine(errorMessage(error)) || '搜索失败' }
        };
      }
    }
  }
};
