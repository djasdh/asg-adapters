const ADAPTER_ID = "agent-native-chat-3ea8c8a0";
const SOURCE_LIST_THREADS = "agent_native_chat_list_threads";
const SOURCE_GET_THREAD = "agent_native_chat_get_thread";

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function textFromError(result) {
  const parts = (result?.content ?? [])
    .filter((item) => item?.type === "text" && typeof item.text === "string")
    .map((item) => item.text);
  return parts.join(" ").trim();
}

function payloadOf(result) {
  if (!result) throw new Error("上游无响应");
  if (result.isError) throw new Error(textFromError(result) || "上游工具返回错误");
  if (result.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }
  const textPart = (result.content ?? []).find(
    (item) => item?.type === "text" && typeof item.text === "string"
  );
  if (!textPart) throw new Error("上游响应缺少可解析内容");
  try {
    return JSON.parse(textPart.text);
  } catch {
    return { text: textPart.text };
  }
}

async function callSource(source, args, ctx) {
  const result = await ctx.mcp.call(source, args);
  return payloadOf(result);
}

function pickArray(value) {
  if (Array.isArray(value)) return value;
  if (!value || typeof value !== "object") return null;
  for (const key of ["threads", "items", "results", "records"]) {
    if (Array.isArray(value[key])) return value[key];
  }
  return null;
}

function listFrom(payload) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== "object") return [];
  return pickArray(payload) ?? pickArray(payload.data) ?? [];
}

function rowId(row) {
  const raw = row?.id ?? row?.threadId ?? row?.thread_id;
  return raw === undefined || raw === null ? "" : String(raw);
}

function oneLine(value) {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

function threadTitle(row) {
  return oneLine(
    row?.title ?? row?.name ?? row?.subject ?? row?.summary ?? row?.id ?? row?.threadId ?? ""
  );
}

function threadText(row) {
  const title = threadTitle(row);
  const summary = oneLine(
    row?.summary ?? row?.description ?? row?.lastMessage ?? row?.preview ?? ""
  );
  if (title && summary && summary !== title) return `${title} — ${summary}`;
  return title || summary || "（无标题会话）";
}

function messageText(row) {
  if (!Array.isArray(row?.messages)) return "";
  return row.messages
    .map((message) => message?.text ?? message?.content ?? message?.body ?? "")
    .join(" ");
}

function searchableText(row) {
  return [
    threadTitle(row),
    row?.summary,
    row?.description,
    row?.lastMessage,
    row?.preview,
    messageText(row),
  ]
    .map(oneLine)
    .join(" ")
    .toLowerCase();
}

function threadRef(id) {
  return `${ADAPTER_ID}@thread=${encodeURIComponent(id)}`;
}

function normalizeError(error) {
  if (error?.code) return error;
  const message = String(error?.message ?? "");
  if (/not.?found|不存在|找不到/i.test(message)) {
    return fail("OBJECT_NOT_FOUND", "未找到指定会话或资源");
  }
  if (/unauthor|auth|401|403|token|credential/i.test(message)) {
    return fail("OBJECT_AUTH_REQUIRED", "上游读取需要登录凭据");
  }
  return error instanceof Error ? error : new Error(message || "上游读取失败");
}

function decodeAddress(address) {
  const match = /^thread=(.+)$/.exec(String(address ?? ""));
  if (!match) throw fail("OBJECT_INVALID_REF", "地址格式无效，应为 thread=<id>");
  let id;
  try {
    id = decodeURIComponent(match[1]);
  } catch {
    throw fail("OBJECT_INVALID_REF", "地址编码无效");
  }
  if (!id.trim()) throw fail("OBJECT_INVALID_REF", "会话 ID 不能为空");
  return id;
}

export async function resolve(address, _options, ctx) {
  try {
    const id = decodeAddress(address);
    const payload = await callSource(SOURCE_GET_THREAD, { threadId: id }, ctx);
    if (payload === null || payload === undefined) {
      throw fail("OBJECT_NOT_FOUND", "未找到指定会话");
    }
    if (typeof payload === "object" && payload.thread === null) {
      throw fail("OBJECT_NOT_FOUND", "未找到指定会话");
    }
    return { type: "thread", data: payload };
  } catch (error) {
    throw normalizeError(error);
  }
}

export const engine = {
  id: "gateway.search:agent-native-chat-3ea8c8a0",
  group: "gateway.search",
  name: "agent-native-chat-3ea8c8a0",
  displayName: "Agent-Native Chat",
  capabilities: () => [
    {
      category: "general",
      requiresQuery: true,
      examples: ["welcome", "release notes", "project update"],
    },
  ],
  runtime: {
    kind: "search",
    async search(query, options, ctx) {
      const startedAt = Date.now();
      try {
        const needle = String(query ?? "").trim().toLowerCase();
        if (!needle) {
          return { ok: true, latencyMs: Date.now() - startedAt, results: [] };
        }
        const payload = await callSource(SOURCE_LIST_THREADS, {}, ctx);
        const rows = listFrom(payload);
        const requested = Number(options?.recallLimit ?? 20);
        const limit = Math.max(1, Math.min(Number.isFinite(requested) ? requested : 20, 50));
        const results = [];
        for (const row of rows) {
          if (results.length >= limit) break;
          const id = rowId(row);
          if (!id) continue;
          if (!searchableText(row).includes(needle)) continue;
          results.push({ ref: threadRef(id), text: oneLine(threadText(row)) });
        }
        return { ok: true, latencyMs: Date.now() - startedAt, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - startedAt,
          error: { kind: "api", message: String(error?.message ?? "搜索失败") },
        };
      }
    },
  },
};
