const SEARCH_TOOL = "amazon_ludodelot_search_products";
const GET_TOOL = "amazon_ludodelot_get_product";
const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/;
const ADDRESS_PATTERN = /^product=([A-Za-z0-9][A-Za-z0-9._-]{0,199})$/;

const PRODUCT_VALIDATORS = [
  (value) => typeof value.id === "string" && ID_PATTERN.test(value.id),
  (value) => typeof value.name === "string",
  (value) => typeof value.price === "number" && Number.isFinite(value.price),
  (value) => typeof value.currency === "string",
  (value) => typeof value.rating === "number" && Number.isFinite(value.rating),
  (value) => Number.isInteger(value.reviewCount) && value.reviewCount >= 0,
  (value) => typeof value.description === "string",
];

function codedError(message, code) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function upstreamError(response) {
  const detail = Array.isArray(response?.content)
    ? response.content
        .filter((part) => part?.type === "text" && typeof part.text === "string")
        .map((part) => part.text)
        .join(" ")
        .replace(/\s+/g, " ")
        .slice(0, 200)
    : "";
  return codedError(
    detail ? `上游读取失败：${detail}` : "上游读取失败",
    "OBJECT_UPSTREAM_ERROR",
  );
}

function parseToolResult(response) {
  if (response?.isError) throw upstreamError(response);
  if (response?.structuredContent !== undefined) return response.structuredContent;
  const textPart = response?.content?.find((part) => part.type === "text");
  if (!textPart || typeof textPart.text !== "string") {
    throw codedError("上游响应缺少 JSON 文本", "OBJECT_UPSTREAM_ERROR");
  }
  try {
    return JSON.parse(textPart.text);
  } catch {
    throw codedError("上游响应不是有效 JSON", "OBJECT_UPSTREAM_ERROR");
  }
}

function isProduct(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  return PRODUCT_VALIDATORS.every((check) => check(value));
}

async function fetchProduct(ctx, productId) {
  const response = await ctx.mcp.call(GET_TOOL, { product_id: productId });
  const data = parseToolResult(response);
  if (data === null) {
    throw codedError(`未找到商品：${productId}`, "OBJECT_NOT_FOUND");
  }
  if (!isProduct(data)) {
    throw codedError("上游商品数据格式异常", "OBJECT_UPSTREAM_ERROR");
  }
  return data;
}

export async function resolve(address, _options, ctx) {
  const match = ADDRESS_PATTERN.exec(address);
  if (!match) {
    throw codedError("未知商品地址", "OBJECT_INVALID_REF");
  }
  const product = await fetchProduct(ctx, match[1]);
  return { type: "product", data: product };
}

async function searchProducts(query, ctx) {
  const response = await ctx.mcp.call(SEARCH_TOOL, { query: query.trim() });
  const data = parseToolResult(response);
  if (!Array.isArray(data) || !data.every(isProduct)) {
    throw codedError("上游搜索结果格式异常", "OBJECT_UPSTREAM_ERROR");
  }
  return data;
}

function toSearchResult(product) {
  if (!ID_PATTERN.test(product.id)) return null;
  const text = [
    product.name,
    product.description,
    `价格 ${product.currency} ${product.price}`,
    `评分 ${product.rating}`,
    `评价数 ${product.reviewCount}`,
  ]
    .join(" | ")
    .replace(/\s+/g, " ")
    .trim();
  return {
    ref: `amazon-ludodelot@product=${product.id}`,
    text,
  };
}

function buildResults(products, recallLimit) {
  const limit =
    Number.isInteger(recallLimit) && recallLimit > 0
      ? recallLimit
      : products.length;
  return products
    .slice(0, limit)
    .map(toSearchResult)
    .filter((item) => item !== null);
}

export const engine = {
  id: "gateway.search:amazon-ludodelot",
  group: "gateway.search",
  name: "amazon-ludodelot",
  displayName: "Amazon Products（样例目录）",
  capabilities: () => [
    {
      category: "general",
      requiresQuery: true,
      examples: ["kindle"],
    },
  ],
  runtime: {
    kind: "search",
    async search(query, options, ctx) {
      const startedAt = Date.now();
      try {
        if (typeof query !== "string" || query.trim() === "") {
          return {
            ok: false,
            latencyMs: Date.now() - startedAt,
            error: { kind: "api", message: "查询关键词不能为空" },
          };
        }
        const products = await searchProducts(query, ctx);
        const results = buildResults(products, options?.recallLimit);
        return { ok: true, latencyMs: Date.now() - startedAt, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - startedAt,
          error: {
            kind: "api",
            message: error?.message || "上游商品搜索失败",
          },
        };
      }
    },
  },
};
