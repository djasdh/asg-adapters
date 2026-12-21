const ADAPTER_ID = 'tomesphere-937f5740';

function codedError(code, message) {
  return Object.assign(new Error(message), { code });
}

function decodePaperId(raw) {
  try {
    const id = decodeURIComponent(raw).trim();
    if (!id) throw new Error('empty');
    return id;
  } catch {
    throw codedError('OBJECT_INVALID_REF', '论文地址中的标识无效');
  }
}

function responseText(response) {
  if (!response || response.isError) {
    throw new Error('上游读取失败');
  }
  const items = Array.isArray(response.content) ? response.content : [];
  const text = items
    .filter((item) => item && item.type === 'text' && typeof item.text === 'string')
    .map((item) => item.text)
    .join('\n')
    .trim();
  if (!text) throw new Error('上游未返回文本内容');
  return text;
}

function parsePaperText(text) {
  if (/^No paper found\b/i.test(text)) {
    throw codedError('OBJECT_NOT_FOUND', '未找到指定论文');
  }
  if (/^Tomesphere could not answer\b/i.test(text)) {
    throw new Error('上游暂时无法回答');
  }
  const lines = text.split(/\r?\n/);
  const titleIndex = lines.findIndex((line) => /^#\s+\S/.test(line));
  const abstractIndex = lines.findIndex(
    (line, index) => index > titleIndex && /^##\s+Abstract\s*$/i.test(line),
  );
  if (titleIndex < 0 || abstractIndex < 0) {
    throw new Error('上游论文响应格式不符合预期');
  }
  const title = lines[titleIndex].replace(/^#\s+/, '').trim();
  const metadata = lines
    .slice(titleIndex + 1, abstractIndex)
    .map((line) => line.trim())
    .filter(Boolean)
    .join(' ');
  let abstract = lines.slice(abstractIndex + 1).join('\n').trim();
  if (/^\(no abstract available\)$/i.test(abstract)) abstract = '';
  return { title, metadata, abstract };
}

export async function resolve(address, _runtime, ctx) {
  const match = /^paper=(.+)$/.exec(address);
  if (!match) throw codedError('OBJECT_INVALID_REF', '未知的论文地址');
  const id = decodePaperId(match[1]);
  const response = await ctx.mcp.call('get_paper', { id });
  const parsed = parsePaperText(responseText(response));
  return {
    type: 'paper',
    data: { id, title: parsed.title, metadata: parsed.metadata, abstract: parsed.abstract },
  };
}

function parseSearchText(text) {
  if (/^No papers found for query:/i.test(text)) return [];
  if (/^Tomesphere could not answer\b/i.test(text)) {
    throw new Error('上游搜索暂时无法回答');
  }
  const rows = text
    .split(/\r?\n/)
    .map((line) => /^-\s+\[([^\]]+)\]\s+(.+)$/.exec(line.trim()))
    .filter(Boolean);
  if (rows.length === 0) {
    throw new Error('上游搜索响应格式不符合预期');
  }
  return rows.map((row) => ({
    id: row[1].trim(),
    summary: row[2].replace(/\s+/g, ' ').trim(),
  }));
}

function searchLimit(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return 10;
  return Math.max(1, Math.min(20, Math.floor(number)));
}

async function runSearch(query, limit, ctx) {
  const response = await ctx.mcp.call('search_papers', { query, k: limit });
  return parseSearchText(responseText(response));
}

export const engine = {
  id: 'gateway.search:tomesphere-937f5740',
  group: 'gateway.search',
  name: 'tomesphere-937f5740',
  displayName: 'Tomesphere 论文搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: [
        'attention is all you need',
        'protein structure prediction with deep learning',
      ],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const text = typeof query === 'string' ? query.trim() : '';
        if (!text) {
          return {
            ok: false,
            latencyMs: Date.now() - started,
            error: { kind: 'api', message: '查询不能为空' },
          };
        }
        const rows = await runSearch(text, searchLimit(options && options.recallLimit), ctx);
        return {
          ok: true,
          latencyMs: Date.now() - started,
          results: rows.map((row) => ({
            ref: `${ADAPTER_ID}@paper=${encodeURIComponent(row.id)}`,
            text: row.summary,
          })),
        };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: {
            kind: 'api',
            message: error && error.message ? error.message : '搜索失败',
          },
        };
      }
    },
  },
};
