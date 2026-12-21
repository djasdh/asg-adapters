const SOURCE_CHECK = 'truvek_a597faf2_check_message';
const SOURCE_RULES = 'truvek_a597faf2_list_rules';
const EMAIL_PREFIX = 'email=';
const LAW_PATTERN = /^law=([a-z][a-z0-9_]*)$/;
const CONSENTS = new Set(['express', 'inferred', 'none', 'unknown']);
const JURISDICTIONS = new Set(['au', 'us', 'ca', 'eu', 'all']);
const BOOLEANS = new Set(['true', 'false']);

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function textOf(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  return content
    .filter((item) => item?.type === 'text' && typeof item.text === 'string')
    .map((item) => item.text)
    .join('\n')
    .trim();
}

function payload(result, label) {
  if (result?.isError) {
    const detail = textOf(result);
    throw fail('UPSTREAM_ERROR', detail ? `${label}失败：${detail}` : `${label}失败`);
  }
  if (result?.structuredContent != null) return result.structuredContent;
  const text = textOf(result);
  if (!text) throw fail('UPSTREAM_INVALID', `${label}返回空响应`);
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function parseOptions(query) {
  const consent = query.get('consent') ?? 'unknown';
  const jurisdiction = query.get('jurisdiction') ?? 'all';
  const sender = query.get('sender_identified') ?? 'false';
  if (!CONSENTS.has(consent) || !JURISDICTIONS.has(jurisdiction) || !BOOLEANS.has(sender)) {
    throw fail('OBJECT_INVALID_REF', 'consent、sender_identified 或 jurisdiction 取值无效');
  }
  return { consent, sender_identified: sender === 'true', jurisdiction };
}

function parseEmail(address) {
  const query = new URLSearchParams(address.slice(EMAIL_PREFIX.length));
  const subject = query.get('subject');
  const body = query.get('body');
  if (subject === null || body === null) {
    throw fail('OBJECT_INVALID_REF', 'email 地址必须包含 subject 与 body');
  }
  return { subject, body, channel: 'email', ...parseOptions(query) };
}

function findRule(node, id) {
  if (Array.isArray(node)) {
    return node.reduce((hit, item) => hit ?? findRule(item, id), null);
  }
  if (!isRecord(node)) return null;
  if ([node.rule, node.rule_id, node.id].includes(id)) return node;
  if (Object.hasOwn(node, id) && isRecord(node[id])) return node[id];
  return Object.values(node).reduce((hit, child) => hit ?? findRule(child, id), null);
}

async function resolveEmail(address, ctx) {
  const args = parseEmail(address);
  const data = payload(await ctx.mcp.call(SOURCE_CHECK, args), '合规检查');
  if (!isRecord(data)) throw fail('UPSTREAM_INVALID', '合规检查返回的不是对象');
  return { type: 'email', data };
}

async function resolveLaw(address, ctx) {
  const match = LAW_PATTERN.exec(address);
  if (!match) throw fail('OBJECT_INVALID_REF', 'law 地址必须为 law=<rule_id>');
  const raw = payload(await ctx.mcp.call(SOURCE_RULES, {}), '规则列表读取');
  const data = findRule(raw, match[1]);
  if (!data) throw fail('OBJECT_NOT_FOUND', `未找到规则 ${match[1]}`);
  return { type: 'law', data };
}

export async function resolve(address, _options, ctx) {
  if (typeof address !== 'string') throw fail('OBJECT_INVALID_REF', '地址必须是字符串');
  if (address.startsWith(EMAIL_PREFIX)) return resolveEmail(address, ctx);
  if (address.startsWith('law=')) return resolveLaw(address, ctx);
  throw fail('OBJECT_INVALID_REF', '未知对象地址');
}
