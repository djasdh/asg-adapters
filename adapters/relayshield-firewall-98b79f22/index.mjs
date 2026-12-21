const ADAPTER_ID = 'relayshield-firewall-98b79f22';
const SOURCE = 'relayshield_screen';
const KINDS = new Set(['url', 'email', 'wallet', 'mcp-server']);
const FLAG_RE = /flag|malicious|phish|scam|block|quarantin/i;

function invalidRef(message) {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function toList(value) {
  if (Array.isArray(value)) return value.map(String);
  if (typeof value === 'string' && value.trim()) return [value.trim()];
  return [];
}

function firstDefined(...values) {
  return values.find((v) => v !== undefined && v !== null);
}

function parseFlagLine(line) {
  const m = /\(([^)]*)\)/.exec(line);
  const text = m ? m[1].trim() : '';
  if (!text || /no flags/i.test(text)) return [];
  return [text];
}

function parseText(text) {
  const v = /\[([A-Z][A-Z_ -]*)\]/.exec(text);
  if (!v) throw new Error('上游文本响应缺少判定');
  const lines = text.split('\n');
  const out = { verdict: v[1].trim(), flags: parseFlagLine(lines[0] ?? '') };
  const sig = /Signals:\s*(.+)/.exec(text);
  if (sig) out.signals = sig[1].trim();
  const note = /Note:\s*(.+)/.exec(text);
  if (note) out.note = note[1].trim();
  return out;
}

function extract(result) {
  if (result && result.structuredContent && typeof result.structuredContent === 'object') {
    return result.structuredContent;
  }
  const text = result?.content?.find?.((c) => c.type === 'text')?.text ?? result?.content?.[0]?.text;
  if (typeof text !== 'string' || !text.trim()) throw new Error('上游返回为空');
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === 'object') return parsed;
  } catch {
    // 非 JSON 时按公开 README 展示的文本判定格式解析
  }
  return text;
}

function parseRaw(raw) {
  if (typeof raw === 'string') return parseText(raw);
  return raw;
}

function parseFlagged(value, verdict, flags) {
  if (typeof value === 'boolean') return value;
  return FLAG_RE.test(verdict) || flags.length > 0;
}

function addExtras(data, parsed) {
  const signals = firstDefined(parsed.signals, parsed.signal);
  if (signals !== undefined) data.signals = signals;
  const note = firstDefined(parsed.note, parsed.disclaimer);
  if (typeof note === 'string' && note) data.note = note;
}

function normalize(result, kind, target) {
  const parsed = parseRaw(extract(result));
  const verdict = String(firstDefined(parsed.verdict, parsed.result, parsed.status) || '').trim();
  if (!verdict) throw new Error('上游响应缺少判定结果');
  const flags = toList(firstDefined(parsed.flags, parsed.reasons));
  const flagged = parseFlagged(parsed.flagged, verdict, flags);
  const data = { kind, target, verdict, flagged, flags };
  addExtras(data, parsed);
  return data;
}

async function callScreen(kind, target, signal, ctx) {
  const result = await ctx.mcp.call(SOURCE, { target, type: kind }, { signal });
  if (result?.isError) {
    const msg = result.content?.[0]?.text ?? '未知错误';
    throw new Error(`上游筛查失败: ${msg}`);
  }
  return result;
}

export async function resolve(address, { signal }, ctx) {
  const m = /^screen=([a-z-]+):(.+)$/.exec(address);
  if (!m || !KINDS.has(m[1])) throw invalidRef('未知或无效的筛查地址');
  const kind = m[1];
  const target = m[2].trim();
  if (!target) throw invalidRef('缺少筛查目标');
  const result = await callScreen(kind, target, signal, ctx);
  return { type: 'screen', data: normalize(result, kind, target) };
}

function locate(query) {
  const q = String(query || '');
  const url = /https?:\/\/[^\s"'<>]+/.exec(q);
  if (url) {
    return { kind: /\bmcp\b/i.test(q) ? 'mcp-server' : 'url', target: url[0].replace(/[),.;]+$/, '') };
  }
  const email = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.exec(q);
  if (email) return { kind: 'email', target: email[0] };
  const wallet = /0x[a-fA-F0-9]{40}\b/.exec(q);
  if (wallet) return { kind: 'wallet', target: wallet[0] };
  return null;
}

function oneLine(value) {
  return String(value).replace(/\s+/g, ' ').trim();
}

function summary(data) {
  const parts = [`[${data.verdict}] (${data.kind}) ${data.target}`];
  if (data.flagged) parts.push('已标记');
  if (data.flags.length) parts.push(`标记: ${data.flags.join('; ')}`);
  if (data.signals !== undefined) {
    const sig = typeof data.signals === 'string' ? data.signals : JSON.stringify(data.signals);
    parts.push(`信号: ${sig}`);
  }
  return oneLine(parts.join(' '));
}

export const engine = {
  id: `gateway.search:${ADAPTER_ID}`,
  group: 'gateway.search',
  name: 'relayshield-firewall',
  displayName: 'RelayShield 威胁筛查',
  capabilities: () => [{
    category: 'general',
    requiresQuery: true,
    examples: [
      '筛查链接 https://www.google.com 是否有威胁情报标记',
      '检查钱包 0x742d35Cc6634C0532925a3b844Bc454e4438f44e 是否被标记',
      'someone@example.com 是否出现在威胁情报中'
    ]
  }],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const found = locate(query);
        if (!found) {
          return { ok: false, latencyMs: Date.now() - started, error: { kind: 'invalid_input', message: '未在查询中找到链接、邮箱或钱包地址' } };
        }
        const result = await callScreen(found.kind, found.target, options?.signal, ctx);
        const data = normalize(result, found.kind, found.target);
        const ref = `${ADAPTER_ID}@screen=${found.kind}:${found.target}`;
        return { ok: true, latencyMs: Date.now() - started, results: [{ ref, text: summary(data) }] };
      } catch (err) {
        return { ok: false, latencyMs: Date.now() - started, error: { kind: 'api', message: err?.message || '筛查失败' } };
      }
    }
  }
};
