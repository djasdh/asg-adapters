const ADAPTER_ID = 'synaplan-74d56cef'
const REF_RE = /^(document|chat|workspace)=([1-9]\d*)$/

const OBJECT_SOURCES = {
  document: 'synaplan_get_document',
  chat: 'synaplan_get_chat',
  workspace: 'synaplan_get_workspace',
}

function textOf(result) {
  if (!result || !Array.isArray(result.content)) return ''
  const block = result.content.find((item) => item && item.type === 'text')
  return typeof block?.text === 'string' ? block.text : ''
}

function upstreamError(result) {
  const message = textOf(result) || '上游工具调用失败'
  let code = 'OBJECT_UPSTREAM_ERROR'
  if (/401|403|api.?key|unauthor|forbidden|credential/i.test(message)) code = 'OBJECT_AUTH_REQUIRED'
  else if (/not.?found|404/i.test(message)) code = 'OBJECT_NOT_FOUND'
  return Object.assign(new Error(message), { code })
}

function parseResult(result) {
  if (!result || result.isError) throw upstreamError(result)
  if (result.structuredContent && typeof result.structuredContent === 'object') {
    return result.structuredContent
  }
  const text = textOf(result)
  if (!text.trim()) throw new Error('上游返回空内容')
  try {
    return JSON.parse(text)
  } catch {
    return { text }
  }
}

async function callSource(source, args, ctx) {
  const result = await ctx.mcp.call(source, args)
  return parseResult(result)
}

function unwrapObject(raw, type) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  for (const key of [type, 'data', 'result']) {
    const nested = raw[key]
    if (nested && typeof nested === 'object' && !Array.isArray(nested)) return nested
  }
  return raw
}

function invalidRef(message) {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' })
}

export async function resolve(address, _options, ctx) {
  const match = REF_RE.exec(String(address ?? ''))
  if (!match) throw invalidRef('未知地址，应为 document=<id>、chat=<id> 或 workspace=<id>')
  const [, type, rawId] = match
  const raw = await callSource(OBJECT_SOURCES[type], { id: Number(rawId) }, ctx)
  const data = unwrapObject(raw, type)
  if (!data) throw Object.assign(new Error('未找到对象'), { code: 'OBJECT_NOT_FOUND' })
  return { type, data }
}

function resultList(data) {
  if (Array.isArray(data)) return data
  if (!data || typeof data !== 'object') return []
  for (const key of ['results', 'documents', 'items', 'hits']) {
    if (Array.isArray(data[key])) return data[key]
  }
  return []
}

function itemId(item) {
  if (!item || typeof item !== 'object') return null
  const value = item.id ?? item.document_id ?? item.doc_id ?? item.file_id
  return value === undefined || value === null ? null : String(value)
}

function oneLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim()
}

function itemText(item) {
  if (typeof item === 'string') return oneLine(item).slice(0, 500)
  if (!item || typeof item !== 'object') return ''
  const title = oneLine(item.title ?? item.name ?? '')
  const body = oneLine(item.snippet ?? item.content ?? item.summary ?? item.text ?? '')
  return [title, body].filter(Boolean).join(' — ').slice(0, 500)
}

export const engine = {
  id: 'gateway.search:synaplan-74d56cef',
  group: 'gateway.search',
  name: 'synaplan-74d56cef',
  displayName: 'Synaplan 文档搜索',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['Synaplan 安装与配置', '项目知识库 检索'],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now()
      try {
        const limit = Math.max(1, Math.min(20, Number(options?.recallLimit) || 10))
        const data = await callSource(
          'synaplan_search_documents',
          { query: String(query ?? ''), limit },
          ctx,
        )
        const results = []
        for (const item of resultList(data)) {
          const id = itemId(item)
          if (!id || !/^[1-9]\d*$/.test(id)) continue
          results.push({
            ref: `${ADAPTER_ID}@document=${id}`,
            text: itemText(item) || `文档 ${id}`,
          })
        }
        return { ok: true, latencyMs: Date.now() - started, results }
      } catch (err) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: String(err?.message || '搜索失败') },
        }
      }
    },
  },
}
