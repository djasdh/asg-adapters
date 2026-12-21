const ADAPTER = 'chesscadence-1baf6249';
const REVIEW_GAME_TOOL = 'chesscadence_1baf6249_review_game';
const REVIEW_PGN_TOOL = 'chesscadence_1baf6249_review_pgn';

const ALLOWED_HOSTS = new Set([
  'chess.com',
  'www.chess.com',
  'lichess.org',
  'www.lichess.org'
]);

function makeError(message, code) {
  const err = new Error(message);
  if (code) err.code = code;
  return err;
}

function decodePart(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    throw makeError('棋局地址编码无效', 'OBJECT_INVALID_REF');
  }
}

function isGamePath(host, pathname) {
  if (host === 'chess.com' || host === 'www.chess.com') {
    return pathname.startsWith('/game/');
  }
  return pathname !== '' && pathname !== '/';
}

function normalizeGameUrl(raw) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw makeError('对局链接格式无效', 'OBJECT_INVALID_REF');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw makeError('对局链接必须使用 HTTP 或 HTTPS', 'OBJECT_INVALID_REF');
  }
  if (url.username || url.password) {
    throw makeError('对局链接不能包含凭据', 'OBJECT_INVALID_REF');
  }
  const host = url.hostname.toLowerCase();
  if (!ALLOWED_HOSTS.has(host)) {
    throw makeError('仅支持 Chess.com 或 Lichess 对局链接', 'OBJECT_INVALID_REF');
  }
  if (!isGamePath(host, url.pathname)) {
    throw makeError('链接不是可识别的对局页面', 'OBJECT_INVALID_REF');
  }
  return url.href;
}

function parseAddress(address) {
  const match = /^(url|pgn):(.+)$/s.exec(address);
  if (!match) {
    throw makeError('地址必须是 url:<编码链接> 或 pgn:<编码 PGN>', 'OBJECT_INVALID_REF');
  }
  const value = decodePart(match[2]);
  if (match[1] === 'url') {
    return { tool: REVIEW_GAME_TOOL, args: { url: normalizeGameUrl(value) } };
  }
  const pgn = value.trim();
  if (!pgn) throw makeError('PGN 不能为空', 'OBJECT_INVALID_REF');
  return { tool: REVIEW_PGN_TOOL, args: { pgn } };
}

function textOf(result) {
  const content = result?.content;
  if (!Array.isArray(content)) return '';
  return content
    .filter(part => part?.type === 'text' && typeof part.text === 'string')
    .map(part => part.text)
    .join('\n')
    .trim();
}

function nonEmptyObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  return Object.keys(value).length > 0;
}

function upstreamError(result) {
  const message = textOf(result) || '未知错误';
  if (/auth|unauthor|sign.?in|\b401\b|\b403\b/i.test(message)) {
    return makeError(`上游需要授权：${message}`, 'OBJECT_AUTH_REQUIRED');
  }
  if (/not found|invalid|unsupported|\b404\b/i.test(message)) {
    return makeError(`上游无法识别该棋局：${message}`, 'OBJECT_NOT_FOUND');
  }
  return makeError(`上游读取失败：${message}`, 'UPSTREAM_ERROR');
}

function payloadOf(result) {
  if (result?.isError) throw upstreamError(result);
  if (nonEmptyObject(result?.structuredContent)) return result.structuredContent;
  const text = textOf(result);
  if (!text) throw makeError('上游返回空结果', 'UPSTREAM_ERROR');
  try {
    const parsed = JSON.parse(text);
    if (nonEmptyObject(parsed)) return parsed;
  } catch {
    // 上游返回非 JSON 文本时保留真实文本，不伪造结构化字段。
  }
  return { text };
}

export async function resolve(address, _options, ctx) {
  const type = address.startsWith('game=') ? 'game' : 'review';
  const request = parseAddress(address.slice(address.indexOf('=') + 1));
  const result = await ctx.mcp.call(request.tool, request.args);
  const data = payloadOf(result);
  const response = { type, data };
  if (type === 'game') {
    response.links = {
      review: {
        ref: `${ADAPTER}@review=${address.slice('game='.length)}`,
        text: '该棋局对应的 ChessCadence 评析对象'
      }
    };
  }
  return response;
}
