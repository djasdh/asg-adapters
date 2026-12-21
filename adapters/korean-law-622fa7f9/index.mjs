const ADAPTER_ID = 'korean-law-622fa7f9';
const SEARCH_TOOL = 'search_admin_rule';
const GET_TOOL = 'get_admin_rule';
const REF_RE = /^admin_rule=(\d{10,20})$/;

function resultText(result) {
  if (Array.isArray(result?.content)) {
    return result.content
      .filter((part) => part?.type === 'text' && typeof part.text === 'string')
      .map((part) => part.text)
      .join('\n');
  }
  if (result?.structuredContent && typeof result.structuredContent === 'object') {
    return JSON.stringify(result.structuredContent);
  }
  return '';
}

function failure(started, message) {
  return {
    ok: false,
    latencyMs: Date.now() - started,
    error: {
      kind: 'api',
      message: String(message || '上游调用失败').replace(/\s+/g, ' ').slice(0, 500)
    }
  };
}

function parseHits(text) {
  const hits = [];
  const blockRe = /(?:^|\n)\d+\.\s+([^\n]+)\n([\s\S]*?)(?=\n\d+\.\s+|$)/g;
  for (const match of text.matchAll(blockRe)) {
    const block = match[2];
    const serial = /행정규칙일련번호:\s*(\d+)/.exec(block)?.[1];
    if (!serial) continue;
    const details = [
      match[1].trim(),
      `일련번호 ${serial}`,
      field(block, '발령일'),
      field(block, '구분'),
      field(block, '소관부처')
    ].filter(Boolean);
    hits.push({
      ref: `${ADAPTER_ID}@admin_rule=${serial}`,
      text: details.join(' · ').replace(/\s+/g, ' ')
    });
  }
  return hits;
}

function field(block, label) {
  const value = new RegExp(`-\\s*${label}:\\s*([^\\n]+)`).exec(block)?.[1]?.trim();
  return value ? `${label} ${value}` : '';
}

function mapReadError(text, id) {
  const message = text.trim() || `未找到行政规则 ${id}`;
  if (/NOT_FOUND|찾을 수 없|없습니다|일치하는 행정규칙이 없/i.test(message)) {
    return Object.assign(new Error(message), { code: 'OBJECT_NOT_FOUND' });
  }
  if (/인증키|API key|apikey|401|403|Unauthorized|Forbidden/i.test(message)) {
    return Object.assign(new Error(message), { code: 'OBJECT_AUTH_REQUIRED' });
  }
  return Object.assign(new Error(message), { code: 'OBJECT_UPSTREAM_ERROR' });
}

export async function resolve(address, context, ctx) {
  const match = REF_RE.exec(address);
  if (!match) {
    throw Object.assign(new Error('未知的行政规则地址'), { code: 'OBJECT_INVALID_REF' });
  }
  const id = match[1];
  let result;
  try {
    result = await ctx.mcp.call(GET_TOOL, { id });
  } catch (error) {
    throw Object.assign(new Error(`读取失败: ${error?.message || error}`), { code: 'OBJECT_UPSTREAM_ERROR' });
  }
  if (result?.isError) throw mapReadError(resultText(result), id);
  const text = resultText(result).trim();
  if (!text) {
    throw Object.assign(new Error(`未找到行政规则 ${id}`), { code: 'OBJECT_NOT_FOUND' });
  }
  const name = /^행정규칙명:\s*(.+)$/m.exec(text)?.[1]?.trim();
  return {
    type: 'admin_rule',
    data: {
      id,
      ...(name ? { name } : {}),
      text
    }
  };
}

export const engine = {
  id: 'gateway.search:korean-law-622fa7f9',
  group: 'gateway.search',
  name: 'korean-law-622fa7f9',
  displayName: '韩国行政规则搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['장기요양급여 제공기준', '외국환거래규정', '과태료 부과기준']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      const q = String(query || '').trim();
      if (!q) return failure(started, '검색어가 필요합니다.');
      const limit = Math.max(1, Math.min(Number(options?.recallLimit) || 10, 20));
      try {
        const result = await ctx.mcp.call(SEARCH_TOOL, { query: q, display: limit });
        if (result?.isError) return failure(started, resultText(result) || '검색에 실패했습니다.');
        const results = parseHits(resultText(result)).slice(0, limit);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return failure(started, error?.message || error);
      }
    }
  }
};
