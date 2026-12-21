const ADAPTER_ID = 'transloadit-media-processing-70dcdcaf'
const REF_PREFIX = `${ADAPTER_ID}@`

const AUTH_CODES = new Set([
  'mcp_missing_auth',
  'mcp_auth_rejected',
  'mcp_insufficient_scope',
  'mcp_credentials_rejected',
])

const NOT_FOUND_CODES = new Set(['mcp_doc_not_found'])
const ROBOT_NAME_RE = /^\/[A-Za-z0-9._~\-/]+$/
const ROBOT_KEYS = new Set(['category', 'search', 'limit', 'cursor'])
const TEMPLATE_KEYS = new Set([
  'page',
  'page_size',
  'sort',
  'order',
  'keywords',
  'include_builtin',
  'include_content',
])
const TEMPLATE_SORTS = new Set(['id', 'name', 'created', 'modified'])
const TEMPLATE_ORDERS = new Set(['asc', 'desc'])
const TEMPLATE_BUILTINS = new Set([
  'all',
  'latest',
  'exclusively-all',
  'exclusively-latest',
])

function invalidRef(message = '未知或无效的对象地址') {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' })
}

function objectNotFound(message) {
  return Object.assign(new Error(message), { code: 'OBJECT_NOT_FOUND' })
}

function oneLine(value) {
  return String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
}

function integerOr(value, fallback) {
  return Number.isInteger(value) ? value : fallback
}

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value)
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value !== ''
}

function parseIntParam(value, fallback, min, max, name) {
  if (value === null || value === '') return fallback
  if (!/^\d+$/.test(value)) throw invalidRef(`参数 ${name} 必须是非负整数`)
  const parsed = Number(value)
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) {
    throw invalidRef(`参数 ${name} 超出允许范围`)
  }
  return parsed
}

function parseBoolean(value, name) {
  if (value === 'true') return true
  if (value === 'false') return false
  throw invalidRef(`参数 ${name} 必须是 true 或 false`)
}

function assignEnum(params, key, allowed, target) {
  const value = params.get(key)
  if (value === null) return
  if (!allowed.has(value)) throw invalidRef(`参数 ${key} 的取值无效`)
  target[key] = value
}

function extractPayload(result) {
  if (result && result.structuredContent && typeof result.structuredContent === 'object') {
    return result.structuredContent
  }
  const text = result?.content?.[0]?.text
  if (typeof text !== 'string') return null
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

function firstError(payload) {
  if (payload && Array.isArray(payload.errors) && payload.errors.length > 0) {
    const error = payload.errors[0]
    if (error && typeof error === 'object') {
      return { code: error.code, message: error.message }
    }
  }
  return {}
}

async function callTool(name, args, ctx) {
  const result = await ctx.mcp.call(name, args)
  const payload = extractPayload(result)
  if (result?.isError || payload?.status === 'error') {
    const error = firstError(payload)
    const message = error.message || '上游读取失败'
    if (AUTH_CODES.has(error.code)) {
      throw Object.assign(new Error(message), { code: 'OBJECT_AUTH_REQUIRED' })
    }
    if (NOT_FOUND_CODES.has(error.code)) throw objectNotFound(message)
    throw Object.assign(new Error(message), { code: error.code || 'UPSTREAM_ERROR' })
  }
  if (payload === null || typeof payload !== 'object') {
    throw new Error('上游响应格式无法解析')
  }
  return payload
}

function withLinks(type, data, links) {
  return Object.keys(links).length > 0 ? { type, data, links } : { type, data }
}

function isDocPath(path) {
  if (typeof path !== 'string') return false
  if (/[\s?#]/.test(path)) return false
  return path === '/docs' || /^\/docs(?:\/|\.md$)/.test(path)
}

function splitDocAddress(raw) {
  const index = raw.indexOf('?')
  const path = index === -1 ? raw : raw.slice(0, index)
  const query = index === -1 ? '' : raw.slice(index + 1)
  if (!isDocPath(path)) throw invalidRef('文档地址必须是 /docs 路径')
  return { path, params: new URLSearchParams(query) }
}

async function resolveDoc(raw, ctx) {
  const { path, params } = splitDocAddress(raw)
  const start = parseIntParam(params.get('start'), 0, 0, Number.MAX_SAFE_INTEGER, 'start')
  const max = parseIntParam(params.get('max'), 50000, 1000, 50000, 'max')
  const payload = await callTool(
    'transloadit_get_doc',
    { url: path, start_index: start, max_chars: max },
    ctx,
  )
  const document = payload.document
  if (!document || typeof document.markdown !== 'string') {
    throw objectNotFound('未找到该文档')
  }
  const links = {}
  if (isFiniteNumber(document.next_start_index)) {
    links.next = {
      ref: `${REF_PREFIX}doc=${path}?start=${document.next_start_index}&max=${max}`,
      text: '下一页文档',
    }
  }
  return withLinks('doc', document, links)
}

async function resolveRobot(raw, ctx) {
  if (!ROBOT_NAME_RE.test(raw)) throw invalidRef('Robot 地址格式无效')
  const payload = await callTool('transloadit_get_robot_help', { robot_name: raw }, ctx)
  const robot =
    payload.robot ||
    (Array.isArray(payload.robots) && payload.robots.length === 1 ? payload.robots[0] : null)
  if (!robot) throw objectNotFound('未找到该 Robot')
  return { type: 'robot', data: robot }
}

function buildRobotArgs(raw) {
  const params = new URLSearchParams(raw)
  for (const key of params.keys()) {
    if (!ROBOT_KEYS.has(key)) throw invalidRef(`未知的 Robot 查询参数：${key}`)
  }
  const args = {
    limit: parseIntParam(params.get('limit'), 20, 1, Number.MAX_SAFE_INTEGER, 'limit'),
  }
  for (const key of ['category', 'search', 'cursor']) {
    const value = params.get(key)
    if (isNonEmptyString(value)) args[key] = value
  }
  return args
}

function robotNextRef(args, cursor) {
  const next = new URLSearchParams()
  if (isNonEmptyString(args.category)) next.set('category', args.category)
  if (isNonEmptyString(args.search)) next.set('search', args.search)
  next.set('limit', String(args.limit))
  next.set('cursor', cursor)
  return `${REF_PREFIX}robot_catalog=${next.toString()}`
}

async function resolveRobotCatalog(raw, ctx) {
  const args = buildRobotArgs(raw)
  const payload = await callTool('transloadit_list_robots', args, ctx)
  if (!Array.isArray(payload.robots)) throw new Error('上游返回的 Robot 列表格式无效')
  const items = payload.robots
    .filter((robot) => robot && typeof robot.name === 'string' && ROBOT_NAME_RE.test(robot.name))
    .map((robot) => ({
      ref: `${REF_PREFIX}robot=${robot.name}`,
      text: oneLine(`${robot.title || robot.name}${robot.summary ? `: ${robot.summary}` : ''}`),
    }))
  const links = {}
  if (isNonEmptyString(payload.next_cursor)) {
    links.next = {
      ref: robotNextRef(args, payload.next_cursor),
      text: '下一页 Robot',
    }
  }
  return withLinks('robot_catalog', { items }, links)
}

function parseTemplateParams(raw) {
  const params = new URLSearchParams(raw)
  for (const key of params.keys()) {
    if (!TEMPLATE_KEYS.has(key)) throw invalidRef(`未知的模板查询参数：${key}`)
  }
  const args = {
    page: parseIntParam(params.get('page'), 1, 1, Number.MAX_SAFE_INTEGER, 'page'),
    page_size: parseIntParam(
      params.get('page_size'),
      50,
      1,
      Number.MAX_SAFE_INTEGER,
      'page_size',
    ),
  }
  assignEnum(params, 'sort', TEMPLATE_SORTS, args)
  assignEnum(params, 'order', TEMPLATE_ORDERS, args)
  assignEnum(params, 'include_builtin', TEMPLATE_BUILTINS, args)
  const includeContent = params.get('include_content')
  if (includeContent !== null) {
    args.include_content = parseBoolean(includeContent, 'include_content')
  }
  const keywords = params.getAll('keywords').filter((value) => value.trim() !== '')
  if (keywords.length > 0) args.keywords = keywords
  return { args, params }
}

function templatePageRef(params, page) {
  const next = new URLSearchParams(params)
  next.set('page', String(page))
  return `${REF_PREFIX}template_catalog=${next.toString()}`
}

function templateLinks(params, page, pageSize, total) {
  const links = {}
  if (isFiniteNumber(total) && page * pageSize < total) {
    links.next = { ref: templatePageRef(params, page + 1), text: '下一页模板' }
  }
  if (page > 1) {
    links.prev = { ref: templatePageRef(params, page - 1), text: '上一页模板' }
  }
  return links
}

async function resolveTemplateCatalog(raw, ctx) {
  const { args, params } = parseTemplateParams(raw)
  const payload = await callTool('transloadit_list_templates', args, ctx)
  if (!Array.isArray(payload.templates)) throw new Error('上游返回的模板列表格式无效')
  const page = integerOr(payload.page, args.page)
  const pageSize = integerOr(payload.page_size, args.page_size)
  const total = integerOr(payload.total, null)
  const data = { templates: payload.templates, page, page_size: pageSize, total }
  return withLinks('template_catalog', data, templateLinks(params, page, pageSize, total))
}

async function resolveProfile(raw, ctx) {
  if (raw !== 'me') throw invalidRef('Workspace 地址仅支持 profile=me')
  const payload = await callTool('transloadit_get_profile', {}, ctx)
  if (!isNonEmptyString(payload.id)) throw new Error('上游返回的 Workspace 资料缺少 id')
  return {
    type: 'profile',
    data: { id: payload.id, name: payload.name, nickname: payload.nickname },
  }
}

export async function resolve(address, _meta, ctx) {
  if (typeof address !== 'string') throw invalidRef()
  if (address.startsWith('doc=')) return resolveDoc(address.slice('doc='.length), ctx)
  if (address.startsWith('robot=')) return resolveRobot(address.slice('robot='.length), ctx)
  if (address.startsWith('robot_catalog=')) {
    return resolveRobotCatalog(address.slice('robot_catalog='.length), ctx)
  }
  if (address.startsWith('template_catalog=')) {
    return resolveTemplateCatalog(address.slice('template_catalog='.length), ctx)
  }
  if (address.startsWith('profile=')) return resolveProfile(address.slice('profile='.length), ctx)
  throw invalidRef()
}

function normalizeQuery(query) {
  if (typeof query !== 'string') return null
  const trimmed = query.trim()
  if (trimmed.length < 2 || trimmed.length > 200) return null
  return trimmed
}

function searchLimit(recallLimit) {
  const value = Number(recallLimit)
  if (!Number.isFinite(value) || value < 1) return 8
  return Math.min(Math.floor(value), 20)
}

function docRefFromUrl(value) {
  if (typeof value !== 'string') return null
  try {
    const path = new URL(value).pathname
    return isDocPath(path) ? `${REF_PREFIX}doc=${path}` : null
  } catch {
    return null
  }
}

function toSearchResult(item) {
  if (!item || typeof item !== 'object') return null
  const ref = docRefFromUrl(item.url) || docRefFromUrl(item.markdown_url)
  if (!ref) return null
  const section = oneLine(item.section)
  const title = oneLine(item.title)
  const excerpt = oneLine(item.excerpt)
  return { ref, text: oneLine(`${section ? `[${section}] ` : ''}${title}: ${excerpt}`) }
}

function searchFailure(started, message) {
  return {
    ok: false,
    latencyMs: Date.now() - started,
    error: { kind: 'api', message },
  }
}

export const engine = {
  id: 'gateway.search:transloadit-media-processing-70dcdcaf',
  group: 'gateway.search',
  name: 'transloadit-media-processing-70dcdcaf',
  displayName: 'Transloadit 文档搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['image resize robot', 'video encoding', 'document convert'],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now()
      try {
        const normalized = normalizeQuery(query)
        if (normalized === null) {
          return searchFailure(started, '查询词长度需为 2 到 200 个字符')
        }
        const payload = await callTool(
          'transloadit_search_docs',
          { query: normalized, limit: searchLimit(options?.recallLimit) },
          ctx,
        )
        const results = Array.isArray(payload.results)
          ? payload.results.map(toSearchResult).filter(Boolean)
          : []
        return { ok: true, latencyMs: Date.now() - started, results }
      } catch (error) {
        return searchFailure(started, error?.message || '搜索失败')
      }
    },
  },
}
