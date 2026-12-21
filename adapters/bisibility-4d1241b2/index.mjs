const ADAPTER_ID = "bisibility-4d1241b2";
const PROJECT_ID = /^prj_[a-z0-9]{24}$/;

function makeError(code, message) {
  return Object.assign(new Error(message), { code });
}

function resultText(result) {
  if (!result || !Array.isArray(result.content)) return "";
  const part = result.content.find(
    (item) => item && item.type === "text" && typeof item.text === "string"
  );
  return part ? part.text : "";
}

function upstreamFailure(result) {
  const text = resultText(result);
  const status =
    result && result.structuredContent
      ? result.structuredContent.status ?? result.structuredContent.code
      : undefined;
  const message = text || "上游读取失败";
  if (
    status === 401 ||
    status === 403 ||
    /unauthori[sz]ed|forbidden|api[ _-]?key|token|鉴权|权限/i.test(message)
  ) {
    return makeError("OBJECT_AUTH_REQUIRED", "需要有效的 bisibility 凭据");
  }
  if (status === 404 || /not[ _-]?found|不存在/i.test(message)) {
    return makeError("OBJECT_NOT_FOUND", "上游未找到对象");
  }
  return makeError("UPSTREAM_ERROR", message);
}

function decodeResult(result) {
  if (result && result.isError) throw upstreamFailure(result);
  if (result && result.structuredContent !== undefined) {
    return result.structuredContent;
  }
  const text = resultText(result);
  if (!text) throw makeError("UPSTREAM_ERROR", "上游返回空响应");
  try {
    return JSON.parse(text);
  } catch {
    throw makeError("UPSTREAM_ERROR", "上游响应不是有效 JSON");
  }
}

function unwrapData(value) {
  if (
    value &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.prototype.hasOwnProperty.call(value, "data")
  ) {
    return value.data;
  }
  return value;
}

function extractRows(value) {
  if (Array.isArray(value)) return value;
  if (value && typeof value === "object") {
    if (Array.isArray(value.items)) return value.items;
    if (Array.isArray(value.projects)) return value.projects;
  }
  throw makeError("UPSTREAM_ERROR", "上游项目列表格式无法识别");
}

function normalizeProject(value) {
  const candidate =
    value &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.prototype.hasOwnProperty.call(value, "project")
      ? value.project
      : value;
  if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) {
    throw makeError("UPSTREAM_ERROR", "上游项目数据格式无法识别");
  }
  if (typeof candidate.id !== "string" || !PROJECT_ID.test(candidate.id)) {
    throw makeError("UPSTREAM_ERROR", "上游项目缺少有效的项目 ID");
  }
  return candidate;
}

function projectLabel(project) {
  const parts = [project.name, project.domain].filter(
    (part) => typeof part === "string" && part.trim()
  );
  return parts.length ? parts.join(" · ") : project.id;
}

async function listProjects(signal, ctx) {
  const result = await ctx.mcp.call(
    "bisibility_list_projects",
    {},
    { signal }
  );
  const rows = extractRows(unwrapData(decodeResult(result)));
  const items = rows.map((row) => {
    const project = normalizeProject(row);
    return {
      ref: `${ADAPTER_ID}@project=${project.id}`,
      text: projectLabel(project)
    };
  });
  return { type: "project-list", data: { items } };
}

async function getProject(id, signal, ctx) {
  const result = await ctx.mcp.call(
    "bisibility_get_project",
    { project_id: id },
    { signal }
  );
  const project = normalizeProject(unwrapData(decodeResult(result)));
  if (project.id !== id) {
    throw makeError("UPSTREAM_ERROR", "上游返回的项目与请求不一致");
  }
  return { type: "project", data: project };
}

export async function resolve(address, options, ctx) {
  const signal = options && options.signal;
  if (address === "projects") {
    return listProjects(signal, ctx);
  }
  const match = /^project=(prj_[a-z0-9]{24})$/.exec(address);
  if (match) {
    return getProject(match[1], signal, ctx);
  }
  throw makeError("OBJECT_INVALID_REF", "未知的对象地址");
}
