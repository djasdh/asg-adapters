const ADAPTER_ID = "logimu-b68d7dcf";
const PRODUCT_SOURCE = "logimu_b68d7dcf_product";
const SHOPPING_SOURCE = "logimu_b68d7dcf_shopping";
const REF_PATTERN = /^(product|price|stock)=(us|uk|de|ca|au|fr|it|es|jp|mx|br|nl|be|in|ie|walmart):([A-Za-z0-9]+)$/;

function oneLine(value) {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

function normalizeId(country, raw) {
  const text = String(raw ?? "").trim();
  if (country === "walmart") {
    return /^\d{6,20}$/.test(text) ? text : null;
  }
  const asin = text.toUpperCase();
  return /^[A-Z0-9]{10}$/.test(asin) ? asin : null;
}

function invalidRef(message) {
  return Object.assign(new Error(message), { code: "OBJECT_INVALID_REF" });
}

function parseRef(address) {
  const match = REF_PATTERN.exec(String(address ?? ""));
  if (!match) throw invalidRef("商品地址格式无效");
  const id = normalizeId(match[2], match[3]);
  if (!id) throw invalidRef("商品标识无效");
  return { type: match[1], country: match[2], id };
}

function textParts(result) {
  if (!Array.isArray(result?.content)) return [];
  return result.content
    .filter((part) => part?.type === "text" && typeof part.text === "string")
    .map((part) => part.text);
}

function textFromResult(result) {
  return textParts(result).join(" ").replace(/\s+/g, " ").trim();
}

function parseJsonText(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function upstreamError(result) {
  const raw = textFromResult(result) || "上游工具返回错误";
  const text = raw.slice(0, 500);
  const auth = /(?:401|403|unauthori[sz]ed|forbidden|api[-_ ]?key|authenticat|sign.?in|paid|subscription|credit)/i.test(text);
  const missing = /(?:404|not found|no such product|unknown asin|no product)/i.test(text);
  const code = auth ? "OBJECT_AUTH_REQUIRED" : missing ? "OBJECT_NOT_FOUND" : "UPSTREAM_ERROR";
  return Object.assign(new Error(text), { code });
}

function unwrapToolResult(result) {
  if (result?.isError) throw upstreamError(result);
  const structured = result?.structuredContent;
  if (structured && typeof structured === "object") return structured;
  const parsed = textParts(result)
    .map(parseJsonText)
    .find((item) => item && typeof item === "object");
  if (parsed) return parsed;
  throw Object.assign(new Error("上游未返回可解析的 JSON 数据"), { code: "UPSTREAM_ERROR" });
}

function display(value) {
  if (value === null || value === undefined) return "";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

function addFact(facts, label, value) {
  const shown = display(value);
  if (shown) facts.push(`${label} ${shown}`);
}

function rowText(row, ref) {
  const facts = [];
  addFact(facts, "价格", row.price);
  addFact(facts, "评分", row.rating);
  addFact(facts, "评价数", row.review_count);
  addFact(facts, "观测", row.observed_at);
  const title = display(row.title ?? row.name ?? ref);
  return oneLine([title, facts.join(" · ")].filter(Boolean).join(" — "));
}

function collectRows(node, rows, seen) {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const item of node) collectRows(item, rows, seen);
    return;
  }
  const rawId = node.product_id;
  if (rawId) {
    const key = String(rawId);
    if (!seen.has(key)) {
      seen.add(key);
      rows.push(node);
    }
  }
  for (const value of Object.values(node)) {
    if (value && typeof value === "object") collectRows(value, rows, seen);
  }
}

function candidateFromRow(row) {
  const id = normalizeId("us", row.product_id);
  if (!id) return null;
  const ref = `${ADAPTER_ID}@product=us:${id}`;
  return { ref, text: rowText(row, ref) };
}

export async function resolve(address, _options, ctx) {
  const ref = parseRef(address);
  const result = await ctx.mcp.call(PRODUCT_SOURCE, {
    asin: ref.id,
    country: ref.country,
    mode: "cache"
  });
  const data = unwrapToolResult(result);
  if (Array.isArray(data) || !Object.keys(data).length) {
    throw Object.assign(new Error("上游返回的商品记录为空"), { code: "OBJECT_NOT_FOUND" });
  }
  return { type: ref.type, data };
}

export const engine = {
  id: "gateway.search:logimu-b68d7dcf",
  group: "gateway.search",
  name: "logimu-b68d7dcf",
  displayName: "Logimu 商品搜索",
  capabilities: () => [
    {
      category: "general",
      requiresQuery: true,
      examples: ["coffee maker", "electric toothbrush", "usb c flash drive 128gb"]
    }
  ],
  runtime: {
    kind: "search",
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const q = oneLine(query);
        if (!q) {
          return {
            ok: false,
            latencyMs: Date.now() - started,
            error: { kind: "api", message: "查询不能为空" }
          };
        }
        const result = await ctx.mcp.call(SHOPPING_SOURCE, { q, country: "us" });
        const data = unwrapToolResult(result);
        const rows = [];
        collectRows(data, rows, new Set());
        const limit = Math.max(1, Math.min(Number(options?.recallLimit) || 10, 20));
        const results = rows
          .map(candidateFromRow)
          .filter(Boolean)
          .slice(0, limit);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: "api", message: error?.message || "上游搜索失败" }
        };
      }
    }
  }
};
