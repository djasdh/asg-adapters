const ADAPTER = "qlane-29f8a004"

const TOOL = Object.freeze({
  listProjects: "qlane_list_projects",
  getProject: "qlane_get_project",
  resolveProject: "qlane_resolve_project",
  listTestSessions: "qlane_list_test_sessions",
  listDefects: "qlane_list_defects",
})

const PR_RE = /^pull-request=([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)#([1-9]\d*)$/
const ANSWER_RE = /^answer=([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)#([1-9]\d*)$/
const REPO_QUERY_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/

function fail(code, message) {
  return Object.assign(new Error(message), { code })
}

function invalidAddress(address) {
  return fail("OBJECT_INVALID_REF", `无效的 Qlane 地址：${String(address)}`)
}

function upstreamError(text) {
  const message = String(text || "").replace(/\s+/g, " ").trim() || "Qlane 上游调用失败"
  if (/not[ -]?found|404/i.test(message)) return fail("OBJECT_NOT_FOUND", message)
  if (/403|forbidden|policy/i.test(message)) return fail("OBJECT_FORBIDDEN", message)
  if (/auth|sign.?in|unauthor|401|login/i.test(message)) {
    return fail("OBJECT_AUTH_REQUIRED", message)
  }
  return fail("UPSTREAM_ERROR", message)
}

function textContent(result) {
  const parts = Array.isArray(result?.content) ? result.content : []
  return parts
    .filter((part) => part?.type === "text" && typeof part.text === "string")
    .map((part) => part.text)
    .join("\n")
}

function parseToolData(result) {
  if (result?.structuredContent && typeof result.structuredContent === "object") {
    return result.structuredContent
  }
  const text = textContent(result)
  if (!text.trim()) throw fail("UPSTREAM_ERROR", "Qlane 上游返回空内容")
  try {
    const value = JSON.parse(text)
    if (value && typeof value === "object") return value
  } catch {
    // 下方统一报错，不把非 JSON 文本当对象。
  }
  throw fail("UPSTREAM_ERROR", "Qlane 上游返回的不是 JSON 对象")
}

async function callTool(ctx, name, args) {
  let result
  try {
    result = await ctx.mcp.call(name, args)
  } catch (error) {
    throw fail("UPSTREAM_ERROR", error?.message || "Qlane 上游调用异常")
  }
  if (result?.isError) throw upstreamError(textContent(result))
  return parseToolData(result)
}

function firstArray(value, keys) {
  if (Array.isArray(value)) return value
  for (const key of keys) {
    if (Array.isArray(value?.[key])) return value[key]
  }
  return []
}

function projectIdOf(row) {
  const value = row?.projectId ?? row?.project?.id ?? row?.id
  return value == null || value === "" ? null : String(value)
}

function projectNameOf(row) {
  const value = row?.project?.name ?? row?.name ?? row?.projectName
  return typeof value === "string" && value ? value : null
}

function projectDescriptionOf(row) {
  const value = row?.project?.description ?? row?.description
  return typeof value === "string" ? value : ""
}

function oneLine(value) {
  return String(value || "").replace(/\s+/g, " ").trim()
}

async function findProjectByName(ctx, name) {
  const data = await callTool(ctx, TOOL.listProjects, {})
  const rows = firstArray(data, ["projects", "items", "results"])
  const hits = rows.filter((row) => projectNameOf(row) === name)
  const ids = [...new Set(hits.map(projectIdOf).filter(Boolean))]
  if (ids.length === 0) {
    throw fail("OBJECT_NOT_FOUND", `未找到名为 ${name} 的 Qlane 项目`)
  }
  if (ids.length > 1) {
    throw fail("OBJECT_AMBIGUOUS", `存在多个同名 Qlane 项目：${name}`)
  }
  return { id: ids[0], name }
}

async function findProjectByRepo(ctx, repository) {
  const data = await callTool(ctx, TOOL.resolveProject, { repository })
  const rows = firstArray(data, ["matches", "projects", "results", "items"])
  const byId = new Map()
  for (const row of rows) {
    const id = projectIdOf(row)
    if (id && !byId.has(id)) byId.set(id, row)
  }
  if (byId.size === 0) {
    throw fail("OBJECT_NOT_FOUND", `Qlane 未返回与 ${repository} 匹配的项目`)
  }
  if (byId.size > 1) {
    throw fail("OBJECT_AMBIGUOUS", `${repository} 对应多个 Qlane 项目，无法自动选定`)
  }
  const [id, row] = [...byId.entries()][0]
  return { id, name: projectNameOf(row) }
}

function parsePullRequest(address, pattern) {
  const match = pattern.exec(address)
  if (!match) throw invalidAddress(address)
  return {
    repository: `${match[1]}/${match[2]}`,
    number: Number(match[3]),
  }
}

function pullRequestRef(kind, pr) {
  return `${ADAPTER}@${kind}=${pr.repository}#${pr.number}`
}

function splitSessions(sessions, repository) {
  const target = repository.toLowerCase()
  const matched = []
  const unmatched = []
  let other = 0
  for (const session of sessions) {
    const fullName = typeof session?.repoFullName === "string" ? session.repoFullName.toLowerCase() : ""
    if (!fullName) unmatched.push(session)
    else if (fullName === target) matched.push(session)
    else other += 1
  }
  return { matched, unmatched, other }
}

async function resolveProjectAddress(rawName, ctx) {
  let name
  try {
    name = decodeURIComponent(rawName)
  } catch {
    throw fail("OBJECT_INVALID_REF", `无效的项目名称编码：${rawName}`)
  }
  if (!name) throw fail("OBJECT_INVALID_REF", "项目名称不能为空")
  const project = await findProjectByName(ctx, name)
  const data = await callTool(ctx, TOOL.getProject, { projectId: project.id })
  return { type: "project", data }
}

async function resolvePullRequest(pr, ctx) {
  const project = await findProjectByRepo(ctx, pr.repository)
  const data = await callTool(ctx, TOOL.listTestSessions, {
    projectId: project.id,
    pullRequestNumber: pr.number,
  })
  const sessions = firstArray(data, ["sessions", "testSessions", "runs", "items"])
  const split = splitSessions(sessions, pr.repository)
  return {
    type: "pull-request",
    data: {
      project,
      repository: pr.repository,
      pullRequestNumber: pr.number,
      sessions: split.matched,
      unmatchedSessions: split.unmatched,
      otherRepositorySessionCount: split.other,
    },
    links: {
      answer: {
        ref: pullRequestRef("answer", pr),
        text: "该 PR 的 Qlane 缺陷汇总",
      },
    },
  }
}

async function resolveAnswer(pr, ctx) {
  const project = await findProjectByRepo(ctx, pr.repository)
  const report = await callTool(ctx, TOOL.listDefects, {
    projectId: project.id,
    repository: pr.repository,
    pullRequestNumber: pr.number,
  })
  return {
    type: "answer",
    data: Object.assign({}, report, {
      project,
      repository: pr.repository,
      pullRequestNumber: pr.number,
    }),
    links: {
      pull_request: {
        ref: pullRequestRef("pull-request", pr),
        text: "该 PR 的 Qlane 测试运行",
      },
    },
  }
}

export async function resolve(address, { signal, version }, ctx) {
  if (typeof address !== "string") throw invalidAddress(address)
  if (address.startsWith("project=")) {
    return resolveProjectAddress(address.slice("project=".length), ctx)
  }
  if (address.startsWith("pull-request=")) {
    return resolvePullRequest(parsePullRequest(address, PR_RE), ctx)
  }
  if (address.startsWith("answer=")) {
    return resolveAnswer(parsePullRequest(address, ANSWER_RE), ctx)
  }
  throw invalidAddress(address)
}

function addProject(target, row) {
  const id = projectIdOf(row)
  const name = projectNameOf(row)
  if (!id || !name) return
  if (!target.has(id)) {
    target.set(id, { id, name, description: projectDescriptionOf(row) })
  }
}

function matchesQuery(row, terms) {
  const text = `${projectNameOf(row) || ""} ${projectDescriptionOf(row)}`.toLowerCase()
  return terms.every((term) => text.includes(term))
}

function uniqueByName(items) {
  const counts = new Map()
  for (const item of items) counts.set(item.name, (counts.get(item.name) || 0) + 1)
  return items.filter((item) => counts.get(item.name) === 1)
}

async function addRepoMatches(ctx, repository, found) {
  let data
  try {
    data = await callTool(ctx, TOOL.resolveProject, { repository })
  } catch {
    return
  }
  const rows = firstArray(data, ["matches", "projects", "results", "items"])
  for (const row of rows) addProject(found, row)
}

async function searchProjects(ctx, query, limit) {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean)
  const found = new Map()
  const data = await callTool(ctx, TOOL.listProjects, {})
  const rows = firstArray(data, ["projects", "items", "results"])
  for (const row of rows) {
    if (matchesQuery(row, terms)) addProject(found, row)
  }
  if (REPO_QUERY_RE.test(query)) await addRepoMatches(ctx, query, found)
  return uniqueByName([...found.values()]).slice(0, limit)
}

function toSearchHit(project) {
  const suffix = project.description ? `：${project.description}` : ""
  return {
    ref: `${ADAPTER}@project=${encodeURIComponent(project.name)}`,
    text: oneLine(`Qlane 项目 ${project.name}（ID ${project.id}）${suffix}`),
  }
}

export const engine = {
  id: "gateway.search:qlane",
  group: "gateway.search",
  name: "qlane",
  displayName: "Qlane 项目",
  capabilities: () => [
    {
      category: "general",
      requiresQuery: true,
      examples: ["checkout", "qlaneai/agent-plugin"],
    },
  ],
  runtime: {
    kind: "search",
    async search(query, options, ctx) {
      const started = Date.now()
      try {
        const text = String(query ?? "").trim()
        if (!text) return { ok: true, latencyMs: Date.now() - started, results: [] }
        const requested = Math.floor(Number(options?.recallLimit) || 10)
        const limit = Math.max(1, requested)
        const projects = await searchProjects(ctx, text, limit)
        return {
          ok: true,
          latencyMs: Date.now() - started,
          results: projects.map(toSearchHit),
        }
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: "api", message: oneLine(error?.message || "Qlane 搜索失败") },
        }
      }
    },
  },
}
