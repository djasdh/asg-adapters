const ADAPTER_ID = 'versicherungs-news-kompakt-versicher-952a8e94';
const OBJECT_TYPE = 'versicherer';
const SEARCH_TOOL = 'vnk_versicherer_suche';
const REF_PREFIX = `${ADAPTER_ID}@${OBJECT_TYPE}=`;
const MAX_LIMIT = 50;

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function normalize(value) {
  return String(value ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ß/g, 'ss')
    .trim();
}

function oneLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function isProfile(value) {
  return Boolean(
    value
    && typeof value === 'object'
    && !Array.isArray(value)
    && typeof value.id === 'string'
    && typeof value.name === 'string'
  );
}

function isProfileList(value) {
  return Array.isArray(value) && value.length > 0 && value.every(isProfile);
}

function searchChildren(children) {
  for (const child of children) {
    const found = findProfiles(child);
    if (found.length > 0) return found;
  }
  return [];
}

function findProfiles(value) {
  if (!value || typeof value !== 'object') return [];
  if (Array.isArray(value)) {
    return isProfileList(value) ? value : searchChildren(value);
  }
  const direct = Object.values(value).find(isProfileList);
  if (direct) return direct;
  return searchChildren(Object.values(value));
}

function assertNotError(result) {
  if (result?.isError) throw fail('OBJECT_UPSTREAM_ERROR', '上游读取失败');
}

function decodePayload(result) {
  if (result?.structuredContent != null) return result.structuredContent;
  const blocks = Array.isArray(result?.content) ? result.content : [];
  const block = blocks.find(item => item?.type === 'text' && typeof item.text === 'string');
  if (!block) throw fail('OBJECT_UPSTREAM_ERROR', '上游未返回可解析内容');
  const text = block.text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  try {
    return JSON.parse(text);
  } catch {
    throw fail('OBJECT_UPSTREAM_ERROR', '上游返回内容不是合法 JSON');
  }
}

function payloadOf(result) {
  assertNotError(result);
  return decodePayload(result);
}

async function searchInsurers(query, ctx) {
  const result = await ctx.mcp.call(SEARCH_TOOL, { suche: query });
  return findProfiles(payloadOf(result));
}

function metricText(profile) {
  const parts = [];
  if (profile.beitraege_mio_eur != null) {
    const year = profile.jahr != null ? ` (${profile.jahr})` : '';
    parts.push(`Beiträge ${profile.beitraege_mio_eur} Mio. €${year}`);
  }
  if (profile.wachstum_prozent != null) {
    parts.push(`Wachstum ${profile.wachstum_prozent} %`);
  }
  return parts.join(' · ');
}

function resultText(profile) {
  const sectors = Array.isArray(profile.sparten) ? profile.sparten.join(', ') : '';
  return oneLine([
    profile.name,
    profile.sitz,
    profile.rechtsform,
    sectors,
    metricText(profile)
  ].filter(Boolean).join(' · '));
}

function refFor(name) {
  return REF_PREFIX + encodeURIComponent(name);
}

function toSearchResult(profile) {
  return { ref: refFor(profile.name), text: resultText(profile) };
}

function clampLimit(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 1) return 10;
  return Math.min(Math.floor(number), MAX_LIMIT);
}

export async function resolve(address, { signal, version }, ctx) {
  const match = /^versicherer=(.+)$/.exec(address);
  if (!match) throw fail('OBJECT_INVALID_REF', '未知的保险公司地址');
  let name;
  try {
    name = decodeURIComponent(match[1]).trim();
  } catch {
    throw fail('OBJECT_INVALID_REF', '保险公司名称编码无效');
  }
  if (!name) throw fail('OBJECT_INVALID_REF', '保险公司名称不能为空');
  const profiles = await searchInsurers(name, ctx);
  const key = normalize(name);
  const exact = profiles.find(profile => normalize(profile.name) === key);
  if (!exact) throw fail('OBJECT_NOT_FOUND', `未找到保险公司：${name}`);
  return { type: OBJECT_TYPE, data: exact };
}

export const engine = {
  id: 'gateway.search:versicherungs-news-kompakt-versicher-952a8e94',
  group: 'gateway.search',
  name: 'versicherer',
  displayName: 'Versicherer suchen',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['Allianz', 'ERGO', 'Köln']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const text = String(query ?? '').trim();
        if (!text) {
          return {
            ok: false,
            latencyMs: Date.now() - started,
            error: { kind: 'input', message: '查询词不能为空' }
          };
        }
        const profiles = await searchInsurers(text, ctx);
        const results = profiles.slice(0, clampLimit(options?.recallLimit)).map(toSearchResult);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: error?.message || '上游查询失败' }
        };
      }
    }
  }
};
