const ADAPTER_ID = 'mario-radar-a9cce336';

const AUTH_RE = /(?:no mario key|does not know this key|mario does not know|unauthori[sz]ed|forbidden|invalid (?:api )?key|missing key|MARIO_API_KEY|\b401\b|\b403\b)/i;
const NOT_FOUND_RE = /(?:not found|no such|does not exist|unknown alert|no alert|introuvable|inconnu|aucune? (?:alerte|fiche)|no service|no result|not watched)/i;

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function collapse(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function normalize(value) {
  return collapse(value).toLowerCase();
}

function textOf(result) {
  const content = result?.content;
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n');
}

function parseMaybeJson(text) {
  const value = text.trim();
  if (!/^[\[{]/.test(value)) return null;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function authError(message) {
  return fail(
    'OBJECT_AUTH_REQUIRED',
    `需要有效的 Mario Radar 账户凭据（Authorization: Bearer <MARIO_API_KEY>）：${message}`,
  );
}

function upstreamError(result) {
  const message = collapse(textOf(result)).slice(0, 500) || '上游工具返回错误';
  if (AUTH_RE.test(message)) return authError(message);
  if (NOT_FOUND_RE.test(message)) {
    return fail('OBJECT_NOT_FOUND', `上游未找到对象：${message}`);
  }
  return new Error(`读取失败：${message}`);
}

async function callTool(ctx, source, args, signal) {
  let result;
  try {
    result = await ctx.mcp.call(source, args, signal ? { signal } : undefined);
  } catch (error) {
    const message = collapse(error?.message ?? error).slice(0, 500);
    if (AUTH_RE.test(message)) throw authError(message);
    throw new Error(`读取失败：上游调用异常：${message}`);
  }
  if (!result || typeof result !== 'object') {
    throw new Error('读取失败：上游没有返回 MCP 结果');
  }
  if (result.isError) throw upstreamError(result);
  return result;
}

function readPayload(result) {
  const text = textOf(result);
  const payload =
    result.structuredContent !== undefined && result.structuredContent !== null
      ? result.structuredContent
      : parseMaybeJson(text);
  return { payload, text };
}

function firstString(object, keys) {
  for (const key of keys) {
    const value = object?.[key];
    if ((typeof value === 'string' || typeof value === 'number') && collapse(value)) {
      return String(value);
    }
  }
  return '';
}

function aliasList(object) {
  const keys = ['slug', 'id', 'key', 'service', 'package', 'name', 'nom', 'title'];
  const values = [];
  for (const key of keys) {
    const value = object?.[key];
    if (typeof value === 'string' || typeof value === 'number') {
      const text = collapse(value);
      if (text && !values.includes(text)) values.push(text);
    }
  }
  return values;
}

function listFromPayload(payload) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') return [];
  const keys = ['results', 'items', 'services', 'packages', 'catalogue', 'matches', 'hits'];
  for (const key of keys) {
    if (Array.isArray(payload[key])) return payload[key];
  }
  if (payload.data && typeof payload.data === 'object' && !Array.isArray(payload.data)) {
    return listFromPayload(payload.data);
  }
  return [];
}

function candidateFromObject(object) {
  if (!object || typeof object !== 'object') return null;
  const aliases = aliasList(object);
  const id = aliases[0];
  if (!id) return null;
  const name = firstString(object, ['name', 'title', 'nom', 'label']) || id;
  const description = firstString(object, ['description', 'summary', 'desc', 'resume', 'text']);
  const text = collapse([name, description].filter(Boolean).join(' — ')) || id;
  return { id, aliases, text, raw: object };
}

function identifierOfLine(body) {
  const backtick = /`([^`\n]{1,120})`/.exec(body);
  if (backtick) return backtick[1];
  const markdown = /^\[([^\]]{1,120})\]\(/.exec(body);
  if (markdown) return markdown[1];
  const leading = /^([A-Za-z0-9@][A-Za-z0-9@._/-]{0,119})(?=\s*[—–:|-]|\s{2,}|$)/.exec(body);
  return leading ? leading[1] : '';
}

function candidateFromLine(raw) {
  const line = collapse(raw);
  if (!line || line.endsWith(':')) return null;
  const body = line.replace(/^(?:[-*•>]+|\d+[.)])\s*/, '');
  const id = identifierOfLine(body);
  if (!/^[A-Za-z0-9@][A-Za-z0-9@._/-]{0,119}$/.test(id)) return null;
  return { id, aliases: [id], text: line, raw: null };
}

function linesFromText(text) {
  const lines = String(text || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#') && !line.endsWith(':'));
  const listed = lines.filter((line) => /^(?:[-*•>]+|\d+[.)])\s+/.test(line));
  return listed.length ? listed : lines;
}

function dedupe(candidates) {
  const seen = new Set();
  const output = [];
  for (const candidate of candidates) {
    const key = normalize(candidate.id);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    output.push(candidate);
  }
  return output;
}

function candidatesFrom(payload, text) {
  const objects = listFromPayload(payload);
  if (objects.length) {
    return dedupe(objects.map(candidateFromObject).filter(Boolean));
  }
  const sourceText = text || (typeof payload === 'string' ? payload : '');
  return dedupe(linesFromText(sourceText).map(candidateFromLine).filter(Boolean));
}

function decodePart(raw) {
  try {
    return decodeURIComponent(raw);
  } catch {
    throw fail('OBJECT_INVALID_REF', '地址中的编码无效');
  }
}

function packageData(candidate) {
  const base = candidate.raw && typeof candidate.raw === 'object' ? candidate.raw : {};
  return {
    ...base,
    id: String(base.id ?? candidate.id),
    text: collapse(base.text ?? candidate.text),
  };
}

function alertData(id, payload, text) {
  if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
    return {
      ...payload,
      id: String(payload.id ?? id),
      text: collapse(payload.text ?? text),
    };
  }
  return { id, text: collapse(text) };
}

function projectData(name, page, payload, text) {
  if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
    return {
      ...payload,
      id: String(payload.id ?? name),
      name: String(payload.name ?? name),
      page: Number(payload.page ?? page),
      text: collapse(payload.text ?? text),
    };
  }
  return { id: name, name, page, text: collapse(text) };
}

function numberFrom(object, keys) {
  for (const key of keys) {
    const value = Number(object?.[key]);
    if (Number.isFinite(value)) return value;
  }
  return null;
}

function hasNextPage(payload, current) {
  if (payload?.hasNext === true || payload?.hasMore === true) return true;
  const total = numberFrom(payload, ['pages', 'totalPages', 'pageCount', 'lastPage']);
  return total !== null && total > current;
}

function pageLinks(name, page, payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return undefined;
  const current = numberFrom(payload, ['page', 'currentPage', 'pageNumber']) ?? page;
  const links = {};
  const encoded = encodeURIComponent(name);
  if (hasNextPage(payload, current)) {
    links.next = {
      ref: `${ADAPTER_ID}@project=${encoded}?page=${current + 1}`,
      text: `第 ${current + 1} 页`,
    };
  }
  if (current > 1) {
    links.prev = {
      ref: `${ADAPTER_ID}@project=${encoded}?page=${current - 1}`,
      text: `第 ${current - 1} 页`,
    };
  }
  return Object.keys(links).length ? links : undefined;
}

async function exactPackage(wanted, ctx, signal) {
  const result = await callTool(ctx, 'mario_radar_find_service', { query: wanted }, signal);
  const { payload, text } = readPayload(result);
  const candidates = candidatesFrom(payload, text);
  const target = normalize(wanted);
  const matches = candidates.filter((candidate) =>
    candidate.aliases.some((alias) => normalize(alias) === target),
  );
  if (matches.length === 0) {
    throw fail('OBJECT_NOT_FOUND', `Mario 目录中没有与“${wanted}”精确匹配的条目`);
  }
  if (matches.length > 1) {
    throw fail('OBJECT_INVALID_REF', `“${wanted}”匹配到多个目录条目，无法确定唯一对象`);
  }
  return matches[0];
}

async function resolvePackage(address, ctx, signal) {
  const match = /^package=(.+)$/.exec(address);
  const wanted = match ? decodePart(match[1]).trim() : '';
  if (!wanted) throw fail('OBJECT_INVALID_REF', 'package 地址缺少名称或 slug');
  const candidate = await exactPackage(wanted, ctx, signal);
  return { type: 'package', data: packageData(candidate) };
}

async function resolveAlert(address, ctx, signal) {
  const match = /^alert=(.+)$/.exec(address);
  const id = match ? decodePart(match[1]).trim() : '';
  if (!id) throw fail('OBJECT_INVALID_REF', 'alert 地址缺少告警 ID');
  const result = await callTool(ctx, 'mario_radar_alerts', { id }, signal);
  const { payload, text } = readPayload(result);
  if (!text.trim() && (payload === null || payload === undefined)) {
    throw fail('OBJECT_NOT_FOUND', `未找到告警：${id}`);
  }
  return { type: 'alert', data: alertData(id, payload, text) };
}

async function resolveProject(address, ctx, signal) {
  const match = /^project=([^?]+)(?:\?page=(\d+))?$/.exec(address);
  const name = match ? decodePart(match[1]).trim() : '';
  const page = match?.[2] ? Number(match[2]) : 1;
  if (!name) throw fail('OBJECT_INVALID_REF', 'project 地址缺少项目名或项目 ID');
  if (!Number.isInteger(page) || page < 1) {
    throw fail('OBJECT_INVALID_REF', 'project 地址中的页码必须为正整数');
  }
  const args = page > 1 ? { project: name, page } : { project: name };
  const result = await callTool(ctx, 'mario_radar_alerts', args, signal);
  const { payload, text } = readPayload(result);
  if (!text.trim() && (payload === null || payload === undefined)) {
    throw fail('OBJECT_NOT_FOUND', `未找到项目或该项目没有工作表：${name}`);
  }
  const links = pageLinks(name, page, payload);
  const response = { type: 'project', data: projectData(name, page, payload, text) };
  if (links) response.links = links;
  return response;
}

export async function resolve(address, { signal } = {}, ctx) {
  if (typeof address !== 'string') throw fail('OBJECT_INVALID_REF', '对象地址必须是字符串');
  if (address.startsWith('package=')) return resolvePackage(address, ctx, signal);
  if (address.startsWith('alert=')) return resolveAlert(address, ctx, signal);
  if (address.startsWith('project=')) return resolveProject(address, ctx, signal);
  throw fail('OBJECT_INVALID_REF', `未知地址：${address}`);
}

export const engine = {
  id: 'gateway.search:mario-radar',
  group: 'gateway.search',
  name: 'mario-radar',
  displayName: 'Mario Radar',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['lodash', '@angular/core', 'ImageMagick'],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      const text = collapse(query);
      if (text.length < 3) {
        return { ok: true, latencyMs: Date.now() - started, results: [] };
      }
      try {
        const result = await callTool(
          ctx,
          'mario_radar_find_service',
          { query: text },
          options?.signal,
        );
        const { payload, responseText } = (() => {
          const parsed = readPayload(result);
          return { payload: parsed.payload, responseText: parsed.text };
        })();
        const candidates = candidatesFrom(payload, responseText);
        const limit = Math.min(10, Math.max(1, Number(options?.recallLimit) || 10));
        const results = candidates.slice(0, limit).map((candidate) => ({
          ref: `${ADAPTER_ID}@package=${encodeURIComponent(candidate.id)}`,
          text: collapse(candidate.text),
        }));
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: collapse(error?.message ?? error) || '搜索失败' },
        };
      }
    },
  },
};
