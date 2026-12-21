const ADAPTER = 'goodwatch-e972fd20'
const SEARCH_TOOL = 'goodwatch_search_titles'
const GET_TOOL = 'goodwatch_get_title'

const TYPE_ALIASES = {
  movie: 'movie',
  film: 'movie',
  show: 'tv-show',
  tv: 'tv-show',
  'tv-show': 'tv-show',
  tv_show: 'tv-show',
  tvshow: 'tv-show',
}

const TYPE_KEYS = ['type', 'mediaType', 'media_type', 'kind', 'media', 'titleType', 'title_type']
const ID_KEYS = ['tmdbId', 'tmdb_id', 'id', 'titleId', 'title_id', 'key', 'mediaId', 'media_id']
const IDENTITY_ID_KEYS = ['id', 'tmdbId', 'tmdb_id', 'titleId', 'title_id']
const TITLE_KEYS = ['title', 'name', 'originalTitle', 'original_title', 'originalName', 'original_name']
const OVERVIEW_KEYS = ['overview', 'description', 'summary', 'tagline']
const YEAR_KEYS = [
  'year',
  'releaseYear',
  'release_year',
  'releaseDate',
  'release_date',
  'firstAirDate',
  'first_air_date',
]
const LIST_KEYS = ['results', 'titles', 'items', 'hits', 'matches', 'records', 'data']
const NESTED_KEYS = ['data', 'result', 'title', 'item', 'media', 'movie', 'show']
const AUTH_HINTS = [
  'unauthorized',
  'authentication',
  'oauth',
  'sign in',
  'sign-in',
  'login',
  '401',
  '403',
  'forbidden',
  'credential',
  'access token',
]
const NOT_FOUND_HINTS = ['not found', '404', 'no such', 'unknown title', 'does not exist', '找不到', '不存在']

function errorWith(code, message) {
  return Object.assign(new Error(message), { code })
}

function invalidRef(message) {
  return errorWith('OBJECT_INVALID_REF', message)
}

function isObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function hasValue(value) {
  return value !== undefined && value !== null && value !== ''
}

function hasAnyValue(record, keys) {
  return keys.some((key) => hasValue(record[key]))
}

function hasIdentity(payload) {
  if (IDENTITY_ID_KEYS.some((key) => hasValue(payload[key]))) return true
  return typeof payload.title === 'string' || typeof payload.name === 'string'
}

function positiveInt(value) {
  return Number.isSafeInteger(value) && value > 0 ? value : null
}

function numericId(raw) {
  const direct = typeof raw === 'number' ? positiveInt(raw) : null
  if (direct !== null) return direct
  if (typeof raw !== 'string') return null
  const match = /^(?:(?:movie|show|tv)[-:])?(\d{1,13})$/.exec(raw.trim())
  if (!match) return null
  return positiveInt(Number(match[1]))
}

function decodeTitleKey(id) {
  if (id >= 2e12) return { type: 'tv-show', id: id - 2e12 }
  if (id >= 1e12) return { type: 'movie', id: id - 1e12 }
  return null
}

function canonicalType(raw) {
  if (typeof raw !== 'string') return null
  return TYPE_ALIASES[raw.trim().toLowerCase()] ?? null
}

function pickId(record) {
  for (const key of ID_KEYS) {
    if (hasValue(record[key])) return record[key]
  }
  return null
}

function firstString(record, keys) {
  for (const key of keys) {
    const value = record[key]
    if (typeof value === 'string' && value.trim()) return value
  }
  return ''
}

function inferType(record) {
  if (hasAnyValue(record, ['first_air_date', 'firstAirDate', 'number_of_seasons', 'numberOfSeasons'])) {
    return 'tv-show'
  }
  if (hasAnyValue(record, ['release_date', 'releaseDate', 'runtime'])) return 'movie'
  return null
}

function typeOfRecord(record) {
  const explicit = canonicalType(firstString(record, TYPE_KEYS))
  if (explicit) return explicit
  return inferType(record)
}

function decodeRecord(record) {
  if (!isObject(record)) return null
  const numeric = numericId(pickId(record))
  if (numeric === null) return null
  const keyed = decodeTitleKey(numeric)
  if (keyed) return keyed
  const type = typeOfRecord(record)
  return type ? { type, id: numeric } : null
}

function titleOf(record) {
  return firstString(record, TITLE_KEYS).replace(/\s+/g, ' ').trim()
}

function overviewOf(record) {
  return firstString(record, OVERVIEW_KEYS).replace(/\s+/g, ' ').trim()
}

function yearOf(record) {
  for (const key of YEAR_KEYS) {
    const match = /(\d{4})/.exec(String(record[key] ?? ''))
    if (match) return match[1]
  }
  return ''
}

function formatText(type, id, title, year, overview) {
  const kind = type === 'movie' ? '电影' : '剧集'
  const head = [title || `#${id}`, year, kind].filter(Boolean).join(' · ')
  if (!overview) return head
  return `${head} — ${overview.slice(0, 240)}`
}

function normalizeRecord(record) {
  const decoded = decodeRecord(record)
  if (!decoded) return null
  const text = formatText(decoded.type, decoded.id, titleOf(record), yearOf(record), overviewOf(record))
  return { ref: `${ADAPTER}@${decoded.type}=${decoded.id}`, text }
}

function arrayAt(value) {
  if (Array.isArray(value)) return value
  if (!isObject(value)) return null
  for (const key of LIST_KEYS) {
    if (Array.isArray(value[key])) return value[key]
  }
  return null
}

function resultList(payload) {
  if (Array.isArray(payload)) return payload
  if (!isObject(payload)) return []
  for (const key of LIST_KEYS) {
    const found = arrayAt(payload[key])
    if (found) return found
  }
  return []
}

function uniqueResults(items) {
  const seen = new Set()
  const out = []
  for (const item of items) {
    if (!item || seen.has(item.ref)) continue
    seen.add(item.ref)
    out.push(item)
  }
  return out
}

function clampLimit(value) {
  const n = Number(value)
  if (!Number.isFinite(n)) return 10
  return Math.min(50, Math.max(1, Math.trunc(n)))
}

function textOf(result) {
  const content = Array.isArray(result?.content) ? result.content : []
  const parts = []
  for (const item of content) {
    if (item && item.type === 'text' && typeof item.text === 'string') parts.push(item.text)
  }
  return parts.join('\n').trim()
}

function mcpError(result) {
  const message = textOf(result) || '上游 MCP 工具返回错误'
  const lower = message.toLowerCase()
  if (AUTH_HINTS.some((hint) => lower.includes(hint))) return errorWith('OBJECT_AUTH_REQUIRED', message)
  if (NOT_FOUND_HINTS.some((hint) => lower.includes(hint))) return errorWith('OBJECT_NOT_FOUND', message)
  return new Error(message)
}

function readResult(result) {
  if (!result) throw errorWith('OBJECT_NOT_FOUND', '上游返回空响应')
  if (result.isError) throw mcpError(result)
  if (result.structuredContent != null) return result.structuredContent
  const text = textOf(result)
  if (!text) throw errorWith('OBJECT_NOT_FOUND', '上游响应没有数据')
  try {
    return JSON.parse(text)
  } catch {
    throw errorWith('OBJECT_NOT_FOUND', '上游响应不是 JSON')
  }
}

function pickObject(value) {
  return isObject(value) ? value : null
}

function nestedObject(payload) {
  for (const key of NESTED_KEYS) {
    const found = pickObject(payload[key])
    if (found) return found
  }
  return null
}

function errorMessage(value) {
  if (typeof value === 'string' && value.trim()) return value
  return '上游返回错误'
}

function unwrapData(payload) {
  if (!isObject(payload)) return null
  if (hasValue(payload.error)) throw errorWith('OBJECT_NOT_FOUND', errorMessage(payload.error))
  if (hasIdentity(payload)) return payload
  const nested = nestedObject(payload)
  if (nested) return nested
  return Object.keys(payload).length ? payload : null
}

function callTool(ctx, name, args, signal) {
  if (signal) return ctx.mcp.call(name, args, { signal })
  return ctx.mcp.call(name, args)
}

async function searchUpstream(query, limit, ctx, signal) {
  const response = await callTool(ctx, SEARCH_TOOL, { query }, signal)
  const payload = readResult(response)
  const items = resultList(payload)
    .map((record) => normalizeRecord(record))
    .filter(Boolean)
  return uniqueResults(items).slice(0, limit)
}

function messageOf(error) {
  if (error instanceof Error) return error.message
  return String(error ?? '未知错误')
}

function failure(started, error) {
  return {
    ok: false,
    latencyMs: Date.now() - started,
    error: { kind: 'api', message: messageOf(error) },
  }
}

export const engine = {
  id: 'gateway.search:goodwatch-e972fd20',
  group: 'gateway.search',
  name: 'goodwatch-e972fd20',
  displayName: 'GoodWatch 影视',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['Breaking Bad', 'Fight Club'],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now()
      const text = typeof query === 'string' ? query.replace(/\s+/g, ' ').trim() : ''
      if (!text) return { ok: true, latencyMs: Date.now() - started, results: [] }
      try {
        const limit = clampLimit(options?.recallLimit)
        const results = await searchUpstream(text, limit, ctx, options?.signal)
        return { ok: true, latencyMs: Date.now() - started, results }
      } catch (error) {
        return failure(started, error)
      }
    },
  },
}

function parseAddress(address) {
  const match = /^(movie|tv-show)=(\d{1,10})$/.exec(String(address ?? '').trim())
  if (!match) throw invalidRef('未知地址')
  const id = positiveInt(Number(match[2]))
  if (id === null) throw invalidRef('未知地址')
  const type = match[1]
  return { type, upstreamType: type === 'movie' ? 'movie' : 'show', id }
}

export async function resolve(address, options, ctx) {
  const ref = parseAddress(address)
  const signal = options?.signal
  const response = await callTool(ctx, GET_TOOL, { type: ref.upstreamType, id: ref.id }, signal)
  const payload = readResult(response)
  const data = unwrapData(payload)
  if (!data) throw errorWith('OBJECT_NOT_FOUND', '未找到该对象')
  return { type: ref.type, data }
}
