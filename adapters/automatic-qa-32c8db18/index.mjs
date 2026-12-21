const ADAPTER = 'automatic-qa-32c8db18';
const FIX_TOOLS = new Set(['lovable', 'cursor', 'bolt', 'claude-code']);
const FINDING_RE = /^[a-z0-9][a-z0-9._-]{0,79}$/;
const SCAN_RE = /^[^\s]{3,300}$/;

function invalidRef(message) {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function upstreamError(result, name) {
  const content = Array.isArray(result?.content) ? result.content : [];
  const part = content.find((item) => item?.type === 'text' && typeof item.text === 'string');
  const message = part?.text || `上游工具 ${name} 读取失败`;
  return Object.assign(new Error(message), { code: 'OBJECT_NOT_FOUND' });
}

function extractText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  const part = content.find((item) => item?.type === 'text' && typeof item.text === 'string');
  return part?.text || '';
}

function asObject(value) {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  return { value };
}

function parseTextResult(text, name) {
  if (!text) {
    throw Object.assign(new Error(`上游工具 ${name} 未返回内容`), { code: 'OBJECT_NOT_FOUND' });
  }
  try {
    return asObject(JSON.parse(text));
  } catch {
    return { text };
  }
}

async function callTool(name, args, ctx) {
  const result = await ctx.mcp.call(name, args);
  if (!result || result.isError) throw upstreamError(result, name);

  const structured = result.structuredContent;
  if (structured !== undefined && structured !== null) return asObject(structured);
  return parseTextResult(extractText(result), name);
}

function parseFinding(raw) {
  if (!FINDING_RE.test(raw)) throw invalidRef('发现项 ID 格式无效');
  return raw;
}

function parseScan(raw) {
  if (!SCAN_RE.test(raw)) throw invalidRef('扫描地址必须是不含空白的公开网址或主机名，长度 3 到 300');
  return raw;
}

function parseFix(raw) {
  const dot = raw.lastIndexOf('.');
  if (dot <= 0 || dot === raw.length - 1) {
    throw invalidRef('修复提示词地址应为 fix=<发现项ID>.<工具>');
  }
  const finding = parseFinding(raw.slice(0, dot));
  const tool = raw.slice(dot + 1);
  if (!FIX_TOOLS.has(tool)) {
    throw invalidRef('工具必须为 lovable、cursor、bolt 或 claude-code');
  }
  return { type: 'fix', finding, tool };
}

function parseAddress(address) {
  if (typeof address !== 'string') throw invalidRef('未知地址');
  if (address.startsWith('scan=')) {
    return { type: 'scan', url: parseScan(address.slice(5)) };
  }
  if (address.startsWith('finding=')) {
    return { type: 'finding', id: parseFinding(address.slice(8)) };
  }
  if (address.startsWith('fix=')) return parseFix(address.slice(4));
  throw invalidRef('未知地址');
}

function findingLinks(id) {
  const ref = (tool) => `${ADAPTER}@fix=${id}.${tool}`;
  return {
    fix_lovable: { ref: ref('lovable'), text: 'Lovable 修复提示词' },
    fix_cursor: { ref: ref('cursor'), text: 'Cursor 修复提示词' },
    fix_bolt: { ref: ref('bolt'), text: 'Bolt 修复提示词' },
    fix_claude_code: { ref: ref('claude-code'), text: 'Claude Code 修复提示词' }
  };
}

export async function resolve(address, _options, ctx) {
  const target = parseAddress(address);

  if (target.type === 'scan') {
    const data = await callTool('automatic_qa_scan_url', { url: target.url }, ctx);
    return { type: 'scan', data };
  }

  if (target.type === 'finding') {
    const data = await callTool('automatic_qa_explain_finding', { id: target.id }, ctx);
    return { type: 'finding', data, links: findingLinks(target.id) };
  }

  const data = await callTool(
    'automatic_qa_fix_prompt',
    { finding: target.finding, tool: target.tool },
    ctx
  );
  return {
    type: 'fix',
    data,
    links: {
      finding: {
        ref: `${ADAPTER}@finding=${target.finding}`,
        text: `发现项 ${target.finding} 的说明`
      }
    }
  };
}
