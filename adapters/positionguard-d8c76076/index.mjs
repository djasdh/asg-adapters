const ADAPTER_ID = "positionguard-d8c76076";

function fail(message, code) {
  throw Object.assign(new Error(message), { code });
}

function parseAddress(address) {
  if (typeof address !== "string") fail("未知地址", "OBJECT_INVALID_REF");
  const eq = address.indexOf("=");
  if (eq <= 0) fail("未知地址", "OBJECT_INVALID_REF");
  const type = address.slice(0, eq);
  if (type !== "group" && type !== "location") fail("未知地址", "OBJECT_INVALID_REF");
  let id;
  try {
    id = decodeURIComponent(address.slice(eq + 1));
  } catch {
    fail("地址无法解析", "OBJECT_INVALID_REF");
  }
  if (!id) fail("地址无法解析", "OBJECT_INVALID_REF");
  return { type, id };
}

function contentText(result) {
  if (!result || !Array.isArray(result.content)) return "";
  return result.content
    .filter((item) => item && item.type === "text" && typeof item.text === "string")
    .map((item) => item.text)
    .join(" ");
}

function toolError(result, tool) {
  const detail = contentText(result).slice(0, 300);
  const auth = /\b(401|403)\b/.test(detail);
  fail(detail || `上游工具 ${tool} 调用失败`, auth ? "OBJECT_AUTH_REQUIRED" : "UPSTREAM_ERROR");
}

function decodeResult(result, tool) {
  if (!result || result.isError) toolError(result || {}, tool);
  if (result.structuredContent && typeof result.structuredContent === "object") {
    return result.structuredContent;
  }
  const text = contentText(result);
  if (!text) fail("上游未返回可解析内容", "UPSTREAM_FORMAT");
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === "object") return parsed;
  } catch {
    // 统一在下方报格式错误。
  }
  fail("上游返回格式异常", "UPSTREAM_FORMAT");
}

async function fetchList(ctx, source, key) {
  const result = await ctx.mcp.call(source, {});
  const data = decodeResult(result, source);
  if (data.status !== undefined && data.status !== "ok") {
    fail(`上游返回状态 ${String(data.status)}`, "UPSTREAM_ERROR");
  }
  if (!Array.isArray(data[key])) fail("上游返回格式异常", "UPSTREAM_FORMAT");
  return data[key];
}

function findByField(items, field, id) {
  return items.find((item) => item && typeof item === "object" && String(item[field]) === id);
}

async function resolveGroup(id, ctx) {
  const groups = await fetchList(ctx, "positionguard_list_groups", "groups");
  const group = findByField(groups, "group_id", id);
  if (!group) fail("未找到该群组", "OBJECT_NOT_FOUND");
  return { type: "group", data: group };
}

async function resolveLocation(id, ctx) {
  const areas = await fetchList(ctx, "positionguard_list_areas", "areas");
  const area = findByField(areas, "area_id", id);
  if (!area) fail("未找到该位置", "OBJECT_NOT_FOUND");
  const result = { type: "location", data: area };
  if (area.group_id !== undefined && area.group_id !== null && String(area.group_id) !== "") {
    const link = {
      ref: `${ADAPTER_ID}@group=${encodeURIComponent(String(area.group_id))}`
    };
    if (typeof area.group_name === "string" && area.group_name) link.text = area.group_name;
    result.links = { group: link };
  }
  return result;
}

export async function resolve(address, _options, ctx) {
  const { type, id } = parseAddress(address);
  if (type === "group") return resolveGroup(id, ctx);
  return resolveLocation(id, ctx);
}
