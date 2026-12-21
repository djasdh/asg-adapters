const ADAPTER = 'imzala-net-hukuk-ve-mevzuat-c2a9c6cb';
const AUTH_RE = /(401|unauthor|forbidden|bearer|anahtar|giriş|yetki|kimlik doğrulan)/i;
const NOT_FOUND_RE = /(bulunamadı|bulunamadi|not found|kayıt yok|eşleşme yok)/i;
const HIT_KEYS = ['sonuclar', 'results', 'hits', 'items', 'kararlar', 'mevzuat', 'kanunlar', 'data'];

function oneLine(value, max = 1500) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

function messageFrom(result) {
  const item = Array.isArray(result?.content)
    ? result.content.find((part) => typeof part?.text === 'string')
    : null;
  return oneLine(item?.text || result?.message || '上游读取失败', 800);
}

function errorWithCode(message, code) {
  return Object.assign(new Error(message), { code });
}

function classify(message, fallbackCode) {
  if (AUTH_RE.test(message)) return 'OBJECT_AUTH_REQUIRED';
  if (NOT_FOUND_RE.test(message)) return 'OBJECT_NOT_FOUND';
  return fallbackCode;
}

function parsePayload(result) {
  if (result?.structuredContent != null) return result.structuredContent;
  const text = messageFrom(result);
  try {
    return JSON.parse(text);
  } catch {
    return text ? { text } : {};
  }
}

async function callRead(ctx, tool, args, fallbackCode = 'READ_FAILED') {
  let result;
  try {
    result = await ctx.mcp.call(tool, args);
  } catch (err) {
    const message = oneLine(err?.message || '上游调用失败', 800);
    throw errorWithCode(message, classify(message, err?.code || fallbackCode));
  }
  if (result?.isError) {
    const message = messageFrom(result);
    throw errorWithCode(message, classify(message, fallbackCode));
  }
  return parsePayload(result);
}

function firstString(obj, keys) {
  for (const key of keys) {
    const value = obj?.[key];
    if (typeof value === 'string' || typeof value === 'number') {
      const text = oneLine(value, 300);
      if (text) return text;
    }
  }
  return '';
}

function citationRefFromHit(hit) {
  const esas = firstString(hit, ['esas', 'esasNo', 'esas_no', 'docket']);
  const karar = firstString(hit, ['karar', 'kararNo', 'karar_no', 'decisionNo']);
  if (esas && karar) return `${ADAPTER}@citation=${esas}|${karar}`;
  const citation = firstString(hit, ['kunye', 'citation', 'atıf', 'atif']);
  const match = /(\d{4}\/\d+)\s*E\.?[\s\S]*?(\d{4}\/\d+)\s*K\.?/i.exec(citation);
  if (match) return `${ADAPTER}@citation=${match[1]}|${match[2]}`;
  const docId = firstString(hit, ['documentId', 'document_id']);
  return /^[A-Za-z0-9._:-]+$/.test(docId) ? `${ADAPTER}@citation=doc:${docId}` : '';
}

function lawRefFromHit(hit) {
  const rawNo = firstString(hit, ['kanun_no', 'kanunNo', 'lawNumber', 'numara', 'number']);
  let lawNo = /^\d{3,5}$/.test(rawNo) ? rawNo : '';
  if (!lawNo) {
    const title = firstString(hit, ['kanun_adi', 'kanunAdi', 'baslik', 'title', 'ad']);
    const match = /(\d{3,5})\s+sayılı/i.exec(title);
    if (match) lawNo = match[1];
  }
  return lawNo ? `${ADAPTER}@law=${lawNo}` : '';
}

function hitText(hit, ref) {
  const values = [
    firstString(hit, ['kunye', 'citation']),
    firstString(hit, ['daire', 'mahkeme']),
    firstString(hit, ['tarih']),
    firstString(hit, ['ozet', 'özet', 'snippet']),
    firstString(hit, ['sonuc', 'durum']),
    firstString(hit, ['kanun_adi', 'kanunAdi', 'baslik', 'title']),
    firstString(hit, ['ozet', 'özet', 'snippet'])
  ].filter(Boolean);
  return oneLine(values.length ? values.join(' · ') : ref);
}

function findHitList(payload) {
  for (const key of HIT_KEYS) {
    if (Array.isArray(payload?.[key])) return payload[key];
  }
  for (const value of Object.values(payload || {})) {
    if (Array.isArray(value) && value.some((entry) => entry && typeof entry === 'object')) {
      return value;
    }
  }
  return [];
}

function mapHits(payload, refBuilder) {
  const prepared = findHitList(payload).map((hit) => {
    const ref = hit && typeof hit === 'object' ? refBuilder(hit) : '';
    return ref ? { ref, text: hitText(hit, ref) } : null;
  });
  return prepared.filter(Boolean);
}

function isNotFoundPayload(data) {
  for (const key of ['bulundu', 'found', 'exists', 'varMi', 'var']) {
    if (data?.[key] === false) return true;
  }
  const status = firstString(data, ['durum', 'status']);
  return Boolean(status) && /(bulunamadı|bulunamadi|not.?found|yok)/i.test(status);
}

function pickDocumentId(data) {
  const places = [data, data?.result, data?.karar, data?.decision, data?.hit];
  for (const place of places) {
    const id = firstString(place, ['documentId', 'document_id', 'docId']);
    if (/^[A-Za-z0-9._:-]+$/.test(id)) return id;
  }
  return '';
}

async function readCitationByDocumentId(documentId, ctx) {
  const data = await callRead(ctx, 'karar_getir', { documentId }, 'OBJECT_NOT_FOUND');
  return { type: 'citation', data };
}

async function resolveCitation(address, ctx) {
  const docMatch = /^citation=doc:([A-Za-z0-9._:-]+)$/.exec(address);
  if (docMatch) return readCitationByDocumentId(docMatch[1], ctx);
  const docket = /^citation=([^|\s]+)\|([^\s]+)$/.exec(address);
  if (!docket) throw errorWithCode('判例引用格式无效', 'OBJECT_INVALID_REF');
  const verified = await callRead(ctx, 'kunye_dogrula', { esas: docket[1], karar: docket[2] }, 'OBJECT_NOT_FOUND');
  if (isNotFoundPayload(verified)) throw errorWithCode('未找到该判例引证', 'OBJECT_NOT_FOUND');
  const documentId = pickDocumentId(verified);
  if (documentId) return readCitationByDocumentId(documentId, ctx);
  return { type: 'citation', data: verified };
}

async function resolveLaw(address, ctx) {
  const match = /^law=(\d+)(?:\/([^/\s]+))?$/.exec(address);
  if (!match) throw errorWithCode('法律引用格式无效', 'OBJECT_INVALID_REF');
  const args = { kanun: match[1] };
  if (match[2]) {
    try {
      args.madde = decodeURIComponent(match[2]);
    } catch {
      throw errorWithCode('条文编码无效', 'OBJECT_INVALID_REF');
    }
  }
  const data = await callRead(ctx, 'mevzuat_getir', args, 'OBJECT_NOT_FOUND');
  if (isNotFoundPayload(data)) throw errorWithCode('未找到该法律或条文', 'OBJECT_NOT_FOUND');
  return { type: 'law', data };
}

export async function resolve(address, { signal, version }, ctx) {
  if (signal?.aborted) throw errorWithCode('请求已取消', 'ABORTED');
  if (typeof address !== 'string' || !address) throw errorWithCode('地址为空', 'OBJECT_INVALID_REF');
  if (address.startsWith('citation=')) return resolveCitation(address, ctx);
  if (address.startsWith('law=')) return resolveLaw(address, ctx);
  throw errorWithCode('未知地址', 'OBJECT_INVALID_REF');
}

function searchLimit(options) {
  const value = Number(options?.recallLimit);
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 20;
}

function addCandidates(target, seen, candidates, limit) {
  for (const candidate of candidates) {
    if (target.length >= limit) return;
    if (seen.has(candidate.ref)) continue;
    seen.add(candidate.ref);
    target.push(candidate);
  }
}

async function searchAll(query, ctx) {
  const tasks = [
    callRead(ctx, 'ictihat_ara', { sorgu: query }, 'SEARCH_FAILED'),
    callRead(ctx, 'mevzuat_ara', { sorgu: query }, 'SEARCH_FAILED')
  ];
  const settled = await Promise.allSettled(tasks);
  if (settled.every((entry) => entry.status === 'rejected')) throw settled[0].reason;
  return settled;
}

export const engine = {
  id: 'gateway.search:imzala-hukuk',
  group: 'gateway.search',
  name: 'imzala-hukuk',
  displayName: 'imzala.net 土耳其判例与立法',
  capabilities: () => [{
    category: 'legal',
    requiresQuery: true,
    examples: ['belirsiz alacak ıslah', 'TBK 344 kira artışı', '5237 sayılı Kanun']
  }],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const cleanQuery = oneLine(query, 500);
        if (!cleanQuery) throw errorWithCode('查询不能为空', 'SEARCH_FAILED');
        if (options?.signal?.aborted) throw errorWithCode('请求已取消', 'ABORTED');
        const limit = searchLimit(options);
        const settled = await searchAll(cleanQuery, ctx);
        const candidates = [];
        const seen = new Set();
        if (settled[0].status === 'fulfilled') {
          addCandidates(candidates, seen, mapHits(settled[0].value, citationRefFromHit), limit);
        }
        if (candidates.length < limit && settled[1].status === 'fulfilled') {
          addCandidates(candidates, seen, mapHits(settled[1].value, lawRefFromHit), limit);
        }
        return { ok: true, latencyMs: Date.now() - started, results: candidates };
      } catch (err) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: oneLine(err?.message || '搜索失败', 800) }
        };
      }
    }
  }
};
