const ADAPTER = 'mending-sounds-ai-film-commercial-au-ba076787';
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/;
const ADDRESS_RE = /^(movie|recipe|price)=(.+)$/;

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function responseText(r) {
  const c = r?.content;
  if (Array.isArray(c)) return c.map((p) => (typeof p?.text === 'string' ? p.text : '')).join('\n');
  return typeof c === 'string' ? c : '';
}

function classify(message) {
  const text = String(message || '');
  if (/(\b401\b|\b403\b|unauthori[sz]ed|forbidden|oauth|sign[ -]?in|log[ -]?in|credential|token)/i.test(text)) {
    return fail('OBJECT_AUTH_REQUIRED', `上游需要登录或有效凭据：${text.slice(0, 200)}`);
  }
  if (/(not found|no such|unknown (job|recipe)|404)/i.test(text)) {
    return fail('OBJECT_NOT_FOUND', `上游未找到对应对象：${text.slice(0, 200)}`);
  }
  return null;
}

function payload(r) {
  if (r?.structuredContent !== undefined && r.structuredContent !== null) return r.structuredContent;
  const text = responseText(r);
  if (!text) throw fail('OBJECT_INVALID_RESPONSE', '上游未返回可解析内容');
  try {
    return JSON.parse(text);
  } catch {
    throw fail('OBJECT_INVALID_RESPONSE', '上游返回内容不是 JSON');
  }
}

async function callTool(ctx, tool, args) {
  let r;
  try {
    r = await ctx.mcp.call(tool, args);
  } catch (e) {
    throw classify(e?.message) || fail('OBJECT_UPSTREAM_ERROR', `调用 ${tool} 失败：${String(e?.message || e).slice(0, 200)}`);
  }
  if (r?.isError) {
    const text = responseText(r) || '上游工具返回错误';
    throw classify(text) || fail('OBJECT_UPSTREAM_ERROR', `调用 ${tool} 失败：${text.slice(0, 200)}`);
  }
  const data = payload(r);
  if (data === null || typeof data !== 'object') throw fail('OBJECT_INVALID_RESPONSE', '上游返回的数据不是对象');
  return data;
}

function decodeBrief(raw) {
  let brief;
  try {
    brief = decodeURIComponent(raw);
  } catch {
    throw fail('OBJECT_INVALID_REF', 'price 地址中的影片简述不是有效的 URL 编码');
  }
  if (brief.trim().length < 2 || brief.length > 2000) {
    throw fail('OBJECT_INVALID_REF', 'price 地址中的影片简述长度需在 2 到 2000 字符之间');
  }
  return brief;
}

export async function resolve(address, { signal, version }, ctx) {
  const match = ADDRESS_RE.exec(address);
  if (!match) throw fail('OBJECT_INVALID_REF', '未知地址，应为 movie=、recipe= 或 price=');
  const type = match[1];
  const raw = match[2];
  if (type === 'price') {
    const data = await callTool(ctx, 'quote_film', { prompt: decodeBrief(raw) });
    return { type: 'price', data };
  }
  if (!ID_RE.test(raw)) throw fail('OBJECT_INVALID_REF', `${type} 地址中的任务标识格式无效`);
  if (type === 'recipe') {
    const data = await callTool(ctx, 'get_recipe', { job_id: raw });
    return { type: 'recipe', data };
  }
  const data = await callTool(ctx, 'job_status', { job_id: raw });
  return {
    type: 'movie',
    data: {
      ...data,
      links: {
        recipe: { ref: `${ADAPTER}@recipe=${raw}`, text: '逐镜头提示词与旁白' }
      }
    }
  };
}
