const OBJECTS = Object.freeze({
  review: { tool: 'review' },
  comment: { tool: 'comment' },
  table: { tool: 'table' },
  slide: { tool: 'slide' },
  citation: { tool: 'citation' },
  document: { tool: 'document' },
})

const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/

function objectError(message, code) {
  const err = new Error(message)
  if (code) err.code = code
  return err
}

function classifyError(message) {
  const lower = String(message || '').toLowerCase()
  if (/unauthor|forbidden|credential|token|401|403|登录|鉴权|凭据/.test(lower)) {
    return 'OBJECT_AUTH_REQUIRED'
  }
  if (/not\s*found|404|不存在|no such/.test(lower)) {
    return 'OBJECT_NOT_FOUND'
  }
  return 'OBJECT_UPSTREAM_ERROR'
}

function decodeId(raw) {
  let id
  try {
    id = decodeURIComponent(raw)
  } catch {
    throw objectError('对象标识编码无效', 'OBJECT_INVALID_REF')
  }
  if (!ID_PATTERN.test(id)) {
    throw objectError('对象标识格式无效', 'OBJECT_INVALID_REF')
  }
  return id
}

function parseAddress(address) {
  if (typeof address !== 'string') {
    throw objectError('地址必须为字符串', 'OBJECT_INVALID_REF')
  }
  const eq = address.indexOf('=')
  if (eq <= 0) {
    throw objectError('未知地址', 'OBJECT_INVALID_REF')
  }
  const type = address.slice(0, eq)
  if (!Object.prototype.hasOwnProperty.call(OBJECTS, type)) {
    throw objectError('未知对象类型', 'OBJECT_INVALID_REF')
  }
  return { type, id: decodeId(address.slice(eq + 1)) }
}

function textOf(result) {
  if (!result || !Array.isArray(result.content)) return ''
  return result.content
    .filter(part => part && part.type === 'text' && typeof part.text === 'string')
    .map(part => part.text)
    .join('\n')
}

function ensureObject(data) {
  if (!data || typeof data !== 'object') {
    throw objectError('上游未返回对象内容', 'OBJECT_NOT_FOUND')
  }
  if (!Array.isArray(data) && Object.keys(data).length === 0) {
    throw objectError('上游返回空对象', 'OBJECT_NOT_FOUND')
  }
  return Array.isArray(data) ? { items: data } : data
}

function unwrap(result) {
  if (!result || typeof result !== 'object') {
    throw objectError('上游返回为空', 'OBJECT_UPSTREAM_ERROR')
  }
  if (result.isError) {
    const message = textOf(result) || '上游工具返回错误'
    throw objectError(message, classifyError(message))
  }
  if (result.structuredContent !== undefined && result.structuredContent !== null) {
    return ensureObject(result.structuredContent)
  }
  const text = textOf(result).trim()
  if (!text) {
    throw objectError('上游未返回可解析内容', 'OBJECT_NOT_FOUND')
  }
  try {
    const parsed = JSON.parse(text)
    if (parsed && typeof parsed === 'object') return ensureObject(parsed)
  } catch {
    // 非 JSON 文本按原文包装，不伪造字段
  }
  return { text }
}

export async function resolve(address, options, ctx) {
  const { type, id } = parseAddress(address)
  let result
  try {
    result = await ctx.mcp.call(OBJECTS[type].tool, { pmcid: id })
  } catch (err) {
    const message = err && err.message ? String(err.message) : '上游工具调用失败'
    const code = err && err.code ? err.code : classifyError(message)
    throw objectError(message, code)
  }
  return { type, data: unwrap(result) }
}
