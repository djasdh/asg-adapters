const ADAPTER = "ai-prices-b4885cad";
const CATEGORY_LIST = ["text", "image", "video", "transcription", "tts", "search", "embedding"];
const CATEGORIES = new Set(CATEGORY_LIST);
const FIND_SOURCE = "ai_prices_find_models";
const PRICES_SOURCE = "ai_prices_model_prices";

const TEXT_OFFER_RE = /^(\d+)\. (.+?): \$([0-9][0-9,]*(?:\.[0-9]+)?) input \/ \$([0-9][0-9,]*(?:\.[0-9]+)?) output per 1M tokens(?:, cached input \$([0-9][0-9,]*(?:\.[0-9]+)?))?(?:, ([\d,]+) context)?\. (https?:\/\/\S+)$/;
const UNIT_OFFER_RE = /^(\d+)\. (.+?): \$([0-9][0-9,]*(?:\.[0-9]+)?) (.+)\. (https?:\/\/\S+)$/;

function codedError(message, code) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function resultText(result) {
  if (result?.isError) {
    const detail = (result.content ?? [])
      .map((part) => part?.text)
      .filter(Boolean)
      .join(" ");
    throw codedError(detail || "上游工具调用失败", "UPSTREAM_ERROR");
  }
  if (result?.structuredContent && typeof result.structuredContent === "object") {
    return JSON.stringify(result.structuredContent);
  }
  const text = (result?.content ?? [])
    .filter((part) => part?.type === "text")
    .map((part) => part.text)
    .join("\n")
    .trim();
  if (!text) throw codedError("上游未返回文本数据", "UPSTREAM_FORMAT");
  return text;
}

async function callText(ctx, source, args) {
  let result;
  try {
    result = await ctx.mcp.call(source, args);
  } catch (error) {
    throw codedError(`上游调用失败：${error?.message ?? String(error)}`, "UPSTREAM_UNAVAILABLE");
  }
  return resultText(result);
}

function makeRef(category, name) {
  return `${ADAPTER}@model=${category}/${encodeURIComponent(name)}`;
}

function parseAddress(address) {
  let rest = String(address ?? "").trim();
  const prefix = `${ADAPTER}@`;
  if (rest.startsWith(prefix)) rest = rest.slice(prefix.length);
  const match = /^model=([a-z]+)\/(.+)$/.exec(rest);
  if (!match || !CATEGORIES.has(match[1])) {
    throw codedError("模型地址格式应为 model=<category>/<模型名>", "OBJECT_INVALID_REF");
  }
  let name;
  try {
    name = decodeURIComponent(match[2]);
  } catch {
    throw codedError("模型地址编码无效", "OBJECT_INVALID_REF");
  }
  if (!name.trim()) throw codedError("模型名不能为空", "OBJECT_INVALID_REF");
  return { category: match[1], name: name.trim() };
}

function recallLimit(value) {
  const raw = Math.floor(Number(value));
  if (!Number.isFinite(raw) || raw < 1) return 10;
  return Math.min(10, raw);
}

function parseSearchInput(query, options) {
  const text = String(query ?? "").trim();
  if (!text) throw codedError("查询词不能为空", "SEARCH_INVALID_QUERY");
  const category = options?.category == null ? "" : String(options.category).trim();
  if (category && !CATEGORIES.has(category)) {
    throw codedError("category 不在上游支持的分类中", "SEARCH_INVALID_CATEGORY");
  }
  return { text, category, limit: recallLimit(options?.recallLimit) };
}

function candidateFromLine(line) {
  const match = /^- (.+) \((text|image|video|transcription|tts|search|embedding)\): /.exec(line);
  if (!match) return null;
  return {
    category: match[2],
    name: match[1].trim(),
    text: line.slice(2).replace(/\s+/g, " ").trim(),
  };
}

async function searchUpstream(input, ctx) {
  const args = { query: input.text };
  if (input.category) args.category = input.category;
  const text = await callText(ctx, FIND_SOURCE, args);
  if (/^No model matches /i.test(text)) return [];
  const candidates = text
    .split(/\r?\n/)
    .filter((line) => line.startsWith("- "))
    .map(candidateFromLine)
    .filter((candidate) => candidate !== null);
  if (!candidates.length) throw codedError("上游搜索响应无法解析", "UPSTREAM_FORMAT");
  return candidates;
}

function toNumber(value) {
  return Number(String(value).replace(/,/g, ""));
}

function parseTextOffer(line) {
  const match = TEXT_OFFER_RE.exec(line);
  if (!match) return null;
  const offer = {
    rank: Number(match[1]),
    seller: match[2].trim(),
    inputUsdPer1mTokens: toNumber(match[3]),
    outputUsdPer1mTokens: toNumber(match[4]),
    pricingUrl: match[7],
  };
  if (match[5] !== undefined) offer.cachedInputUsdPer1mTokens = toNumber(match[5]);
  if (match[6] !== undefined) offer.contextTokens = toNumber(match[6]);
  return offer;
}

function parseUnitOffer(line) {
  const match = UNIT_OFFER_RE.exec(line);
  if (!match) return null;
  return {
    rank: Number(match[1]),
    seller: match[2].trim(),
    priceUsd: toNumber(match[3]),
    unit: match[4].trim(),
    pricingUrl: match[5],
  };
}

function parseOffer(line, category) {
  return category === "text" ? parseTextOffer(line) : parseUnitOffer(line);
}

function parseOffers(text, category) {
  const lines = text.split(/\r?\n/).filter((line) => /^\d+\. /.test(line));
  const offers = lines.map((line) => parseOffer(line, category));
  if (!offers.length || offers.includes(null)) {
    throw codedError("上游报价格式无法解析", "UPSTREAM_FORMAT");
  }
  return offers;
}

function parseHeader(line) {
  const match = /^(.+) \((text|image|video|transcription|tts|search|embedding)\) at .*cheapest first\./.exec(line);
  if (!match) return null;
  return { model: match[1].trim(), category: match[2] };
}

function addExtras(data, text) {
  const compare = /Compare with your volume: (https?:\/\/\S+)/.exec(text);
  if (compare) data.compareUrl = compare[1];
  const updated = /updated (\d{4}-\d{2}-\d{2})\./.exec(text);
  if (updated) data.updated = updated[1];
  return data;
}

function parseModelPage(text, target) {
  const head = parseHeader(text.split(/\r?\n/, 1)[0] || "");
  if (!head) throw codedError("上游模型响应无法解析", "UPSTREAM_FORMAT");
  if (head.category !== target.category || head.model !== target.name) {
    throw codedError(`未找到精确匹配的模型：${target.category}/${target.name}`, "OBJECT_NOT_FOUND");
  }
  const data = {
    model: head.model,
    category: head.category,
    ref: makeRef(head.category, head.model),
    offers: parseOffers(text, head.category),
  };
  return addExtras(data, text);
}

export async function resolve(address, _options, ctx) {
  const target = parseAddress(address);
  const text = await callText(ctx, PRICES_SOURCE, {
    model: target.name,
    category: target.category,
  });
  if (/^No model matches /i.test(text)) {
    throw codedError(`未找到模型：${target.category}/${target.name}`, "OBJECT_NOT_FOUND");
  }
  return { type: "model", data: parseModelPage(text, target) };
}

export const engine = {
  id: "gateway.search:ai-prices-b4885cad",
  group: "gateway.search",
  name: "ai-prices-b4885cad",
  displayName: "AI API 模型价格",
  capabilities: () => [
    {
      category: "general",
      requiresQuery: true,
      examples: ["gpt-oss", "claude sonnet", "flux"],
    },
  ],
  runtime: {
    kind: "search",
    async search(query, options, ctx) {
      const started = Date.now();
      try {
        const input = parseSearchInput(query, options);
        const hits = await searchUpstream(input, ctx);
        const results = hits.slice(0, input.limit).map((hit) => ({
          ref: makeRef(hit.category, hit.name),
          text: hit.text,
        }));
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: "api", message: error?.message ?? String(error) },
        };
      }
    },
  },
};
