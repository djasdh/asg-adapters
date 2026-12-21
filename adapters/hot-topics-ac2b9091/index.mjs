const SOURCE_NAMES = ['weibo', 'baidu', 'zhihu', 'google_trends'];
const SOURCE_SET = new Set(SOURCE_NAMES);
const MAX_POSITION = 50;
const TREND_ADDRESS = /^trend=(weibo|baidu|zhihu|google_trends):([1-9]\d*)$/;
const TITLE_KEYS = ['title', 'word', 'topic', 'text', 'question'];
const NESTED_KEYS = ['topics', 'items', 'results', 'data', 'list', 'trends', 'hot', 'raw', 'content', 'payload'];
const LIST_LINE = /^(?:[-*•]\s+|\d+\s*[.、)）]\s*|[①-⑳]\s*|\d+\uFE0F?\u20E3\s*)(.+)$/u;
const NOISE_TITLE = /(?:不可用|unavailable|获取失败|暂无数据|无数据|数据时间|更新时间)/i;

function fail(message, code) {
  return Object.assign(new Error(message), { code });
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function textOf(result) {
  if (!Array.isArray(result?.content)) return '';
  return result.content
    .filter(part => part && typeof part.text === 'string')
    .map(part => part.text)
    .join('\n')
    .trim();
}

function unfence(text) {
  return text
    .replace(/^\uFEFF/, '')
    .replace(/^```[a-zA-Z]*\s*\n?/, '')
    .replace(/\n?```$/, '')
    .trim();
}

function readPayload(result) {
  const structured = result?.structuredContent;
  if (structured !== undefined && structured !== null) {
    return { kind: 'json', value: structured };
  }
  const text = unfence(textOf(result));
  if (!text) return { kind: 'text', text: '' };
  if (/^[\[{]/.test(text)) {
    try {
      return { kind: 'json', value: JSON.parse(text) };
    } catch {
      // 继续按文本格式解析
    }
  }
  return { kind: 'text', text };
}

function titleOf(value) {
  if (!isPlainObject(value)) return null;
  for (const key of TITLE_KEYS) {
    const candidate = value[key];
    if (typeof candidate === 'string' && candidate.trim()) return candidate.trim();
  }
  return null;
}

function isForeignSource(node, source) {
  const actual = node.source ?? node.platform ?? node.provider;
  if (typeof actual !== 'string' || !SOURCE_SET.has(actual)) return false;
  return actual !== source;
}

function selectSource(sources, source) {
  if (Array.isArray(sources)) {
    return sources.find(entry => isPlainObject(entry)
      && (entry.source === source || entry.name === source || entry.id === source || entry.platform === source));
  }
  if (isPlainObject(sources)) return sources[source];
  return undefined;
}

function collectArray(items, source, depth) {
  const titles = [];
  for (const item of items) {
    if (typeof item === 'string') {
      const title = item.trim();
      if (title) titles.push(title);
      continue;
    }
    titles.push(...collectTitles(item, source, depth + 1));
  }
  return titles;
}

function collectContainers(node, source, depth) {
  if (node[source] !== undefined) return collectTitles(node[source], source, depth + 1);
  if (node.sources !== undefined) {
    const selected = selectSource(node.sources, source);
    if (selected !== undefined) return collectTitles(selected, source, depth + 1);
  }
  for (const key of NESTED_KEYS) {
    if (node[key] === undefined) continue;
    const found = collectTitles(node[key], source, depth + 1);
    if (found.length > 0) return found;
  }
  return [];
}

function collectObject(node, source, depth) {
  const nested = collectContainers(node, source, depth);
  if (nested.length > 0) return nested;
  const title = titleOf(node);
  return title ? [title] : [];
}

function collectTitles(node, source, depth = 0) {
  if (depth > 6) return [];
  if (Array.isArray(node)) return collectArray(node, source, depth);
  if (!isPlainObject(node)) return [];
  if (isForeignSource(node, source)) return [];
  return collectObject(node, source, depth);
}

function normalizeLine(line) {
  const withoutHeading = line.replace(/^\s*#{1,6}\s*/, '').trim();
  return withoutHeading.replace(/^(\*\*|__)(.*)\1$/, '$2').trim();
}

function cleanTitle(raw) {
  const plain = raw.replace(/\*\*|__|`/g, '').trim();
  return plain.replace(/^\[([^\]]+)\]\([^)]*\)$/, '$1').trim();
}

function markdownTitles(text) {
  const titles = [];
  for (const line of text.split(/\r?\n/)) {
    const match = LIST_LINE.exec(normalizeLine(line));
    if (!match) continue;
    const title = cleanTitle(match[1]);
    if (title && !NOISE_TITLE.test(title)) titles.push(title);
  }
  return titles;
}

function extractTitles(result, source) {
  const payload = readPayload(result);
  if (payload.kind === 'json') return collectTitles(payload.value, source, 0);
  return markdownTitles(payload.text);
}

function errorCode(message) {
  return /free_limit_reached|invalid_api_key|insufficient_balance|unauthor|forbidden|quota|额度|付费/i.test(message)
    ? 'OBJECT_AUTH_REQUIRED'
    : 'UPSTREAM_ERROR';
}

export async function resolve(address, context, ctx) {
  const match = TREND_ADDRESS.exec(address);
  if (!match) {
    throw fail('热点地址无效，应为 trend=<数据源>:<位次>', 'OBJECT_INVALID_REF');
  }
  const [, source, positionText] = match;
  const position = Number(positionText);
  if (!Number.isSafeInteger(position) || position > MAX_POSITION) {
    throw fail(`热点位次必须在 1-${MAX_POSITION} 之间`, 'OBJECT_INVALID_REF');
  }
  const result = await ctx.mcp.call('hot_topics_get_trending', { track: 'raw', sources: [source] });
  if (result?.isError) {
    const detail = textOf(result) || '上游返回错误';
    throw fail(`读取热点失败：${detail}`, errorCode(detail));
  }
  const titles = extractTitles(result, source);
  if (titles.length === 0) {
    throw fail('上游未返回可用的热点列表，数据源可能暂不可用或响应格式已变化', 'UPSTREAM_ERROR');
  }
  if (position > titles.length) {
    throw fail(`上游榜单中没有第 ${position} 条热点`, 'OBJECT_NOT_FOUND');
  }
  return {
    type: 'trend',
    data: { source, position, title: titles[position - 1] }
  };
}
