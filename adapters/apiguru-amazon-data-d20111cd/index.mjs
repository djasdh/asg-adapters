const ADAPTER_ID = "apiguru-amazon-data-d20111cd";
const DEFAULT_GEO = "US";
const ASIN_RE = /^[A-Z0-9]{10}$/;
const REF_RE = /^(?:([A-Za-z]{2}):)?([A-Za-z0-9]{10})$/;
const GEOS = new Set([
  "US", "CA", "DE", "MX", "UK", "FR", "IT", "ES", "AU", "BR", "IN",
  "JP", "NL", "AE", "PL", "SA", "SG", "SE", "TR", "BE", "IE", "ZA", "EG"
]);

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

function cleanText(value) {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

function invalidRef(message = "地址格式无效") {
  return Object.assign(new Error(message), { code: "OBJECT_INVALID_REF" });
}

function badResponse(message) {
  return Object.assign(new Error(message), { code: "OBJECT_UPSTREAM_ERROR" });
}

function upstreamError(payload) {
  const status = Number(payload?.http_status ?? payload?.status ?? 0);
  const message = cleanText(payload?.error || payload?.message || "上游读取失败");
  let code = "OBJECT_UPSTREAM_ERROR";
  if (payload?.x402Version || status === 401 || status === 402 || status === 403) {
    code = "OBJECT_AUTH_REQUIRED";
  } else if (status === 404) {
    code = "OBJECT_NOT_FOUND";
  }
  return Object.assign(new Error(message || "上游读取失败"), { code });
}

function readPayload(result) {
  if (isObject(result?.structuredContent)) return result.structuredContent;
  const block = Array.isArray(result?.content)
    ? result.content.find((item) => typeof item?.text === "string")
    : null;
  if (!block) return {};
  try {
    return JSON.parse(block.text);
  } catch {
    return { error: block.text };
  }
}

async function callTool(name, args, ctx) {
  const result = await ctx.mcp.call(name, args);
  const payload = readPayload(result);
  if (result?.isError) throw upstreamError(payload);
  if (payload?.success === false) throw upstreamError(payload);
  return payload;
}

function unwrapData(payload) {
  if (!isObject(payload)) throw badResponse("上游响应不是对象");
  if (Array.isArray(payload.data)) return { results: payload.data };
  if (isObject(payload.data)) return payload.data;
  return payload;
}

function parseRef(address) {
  const match = REF_RE.exec(address);
  if (!match) throw invalidRef("地址应为 <geo>:<asin> 或 10 位 ASIN");
  const geo = (match[1] || DEFAULT_GEO).toUpperCase();
  const asin = match[2].toUpperCase();
  if (!GEOS.has(geo)) throw invalidRef(`未知市场代码: ${geo}`);
  return { geo, asin };
}

function refFor(type, geo, asin) {
  return `${ADAPTER_ID}@${type}=${geo}:${asin}`;
}

function productLinks(geo, asin) {
  return {
    review: { ref: refFor("review", geo, asin), text: "商品评论" },
    stock: { ref: refFor("stock", geo, asin), text: "报价与库存" }
  };
}

function reviewLinks(geo, asin) {
  return {
    product: { ref: refFor("product", geo, asin), text: "商品详情" },
    stock: { ref: refFor("stock", geo, asin), text: "报价与库存" }
  };
}

function stockLinks(geo, asin) {
  return {
    product: { ref: refFor("product", geo, asin), text: "商品详情" },
    review: { ref: refFor("review", geo, asin), text: "商品评论" }
  };
}

async function resolveProduct(address, ctx) {
  const { geo, asin } = parseRef(address);
  const payload = await callTool("product_details", { asin, geo }, ctx);
  const data = unwrapData(payload);
  if (!isObject(data) || !(data.asin || data.product_title)) {
    throw badResponse("上游未返回商品记录");
  }
  return { type: "product", data, links: productLinks(geo, asin) };
}

async function resolveReview(address, ctx) {
  const { geo, asin } = parseRef(address);
  const payload = await callTool("product_reviews", { asin, geo }, ctx);
  const data = unwrapData(payload);
  if (!isObject(data) || !(data.asin || Array.isArray(data.product_reviews) || isObject(data.review_histogram))) {
    throw badResponse("上游未返回评论记录");
  }
  return { type: "review", data, links: reviewLinks(geo, asin) };
}

async function resolveStock(address, ctx) {
  const { geo, asin } = parseRef(address);
  const payload = await callTool("offers_stock", { asins: asin, geo }, ctx);
  const data = unwrapData(payload);
  if (!isObject(data) || Object.keys(data).length === 0) {
    throw badResponse("上游未返回报价与库存记录");
  }
  return { type: "stock", data, links: stockLinks(geo, asin) };
}

export async function resolve(address, _options, ctx) {
  const text = String(address ?? "");
  if (text.startsWith("product=")) return resolveProduct(text.slice(8), ctx);
  if (text.startsWith("review=")) return resolveReview(text.slice(7), ctx);
  if (text.startsWith("stock=")) return resolveStock(text.slice(6), ctx);
  throw invalidRef("未知对象类型");
}

function toSearchResult(row) {
  const asin = cleanText(row?.asin).toUpperCase();
  if (!ASIN_RE.test(asin)) return null;
  const parts = [cleanText(row.product_title || row.title || asin)];
  if (row.product_price) parts.push(`价格 ${cleanText(row.product_price)}`);
  if (row.product_star_rating) parts.push(`评分 ${cleanText(row.product_star_rating)}`);
  if (row.is_sponsored) parts.push("赞助");
  return {
    ref: refFor("product", DEFAULT_GEO, asin),
    text: parts.join(" | ")
  };
}

function searchLimit(options) {
  const raw = Number(options?.recallLimit);
  if (!Number.isFinite(raw) || raw <= 0) return 10;
  return Math.min(48, Math.floor(raw));
}

async function runSearch(query, options, ctx) {
  const q = cleanText(query);
  if (!q) return { ok: false, error: { kind: "api", message: "查询词不能为空" } };
  const limit = searchLimit(options);
  const payload = await callTool("search", { query: q, geo: DEFAULT_GEO, limit }, ctx);
  const rows = Array.isArray(payload.products) ? payload.products : [];
  const seen = new Set();
  const results = [];
  for (const row of rows) {
    const item = toSearchResult(row);
    if (!item || seen.has(item.ref)) continue;
    seen.add(item.ref);
    results.push(item);
    if (results.length >= limit) break;
  }
  return { ok: true, results };
}

export const engine = {
  id: "gateway.search:apiguru-amazon-data-d20111cd",
  group: "gateway.search",
  name: "apiguru-amazon-data-d20111cd",
  displayName: "Apiguru 亚马逊商品搜索",
  capabilities: () => [
    {
      category: "general",
      requiresQuery: true,
      examples: ["wireless earbuds", "B09DJLW458"]
    }
  ],
  runtime: {
    kind: "search",
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const outcome = await runSearch(query, options, ctx);
        const latencyMs = Date.now() - started;
        if (!outcome.ok) return { ok: false, latencyMs, error: outcome.error };
        return { ok: true, latencyMs, results: outcome.results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: "api", message: cleanText(error?.message || "搜索失败") }
        };
      }
    }
  }
};
