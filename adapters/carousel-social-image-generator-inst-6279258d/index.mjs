const TOOL = 'fluidfaith--carousel-social-image-generator';
const ALLOWED_FIELDS = new Set(['text', 'brand', 'platforms', 'format']);
const PLATFORM_RE = /^[a-z0-9][a-z0-9-]*$/;

function fail(message, code) {
  throw Object.assign(new Error(message), { code });
}

function firstDefined(...values) {
  for (const value of values) {
    if (value !== undefined && value !== null) return value;
  }
  return undefined;
}

function tryJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function decodePart(part) {
  try {
    return decodeURIComponent(part);
  } catch {
    fail('地址中的百分号编码无效', 'OBJECT_INVALID_REF');
  }
}

function readFields(raw) {
  const fields = {};
  for (const part of raw.split('|')) {
    const index = part.indexOf('=');
    if (index <= 0) fail('任务参数必须为 key=value 形式', 'OBJECT_INVALID_REF');
    const key = part.slice(0, index);
    if (!ALLOWED_FIELDS.has(key) || key in fields) {
      fail(`任务参数键无效或重复：${key}`, 'OBJECT_INVALID_REF');
    }
    fields[key] = decodePart(part.slice(index + 1));
  }
  return fields;
}

function parseBrand(value) {
  if (!value) fail('缺少 brand', 'OBJECT_INVALID_REF');
  if (!value.startsWith('{')) return { name: value };
  const brand = tryJson(value);
  if (!isPlainObject(brand)) fail('brand JSON 必须是对象', 'OBJECT_INVALID_REF');
  return brand;
}

function canonicalPlatform(value) {
  if (typeof value !== 'string') return undefined;
  const platform = value.trim().toLowerCase();
  return PLATFORM_RE.test(platform) ? platform : undefined;
}

function parsePlatform(value) {
  const platform = canonicalPlatform(value);
  if (!platform) fail(`平台标识无效：${value}`, 'OBJECT_INVALID_REF');
  return platform;
}

function parsePlatforms(value) {
  if (value === undefined || value.trim() === '') return undefined;
  const out = [];
  for (const part of value.split(',')) {
    const platform = parsePlatform(part);
    if (!out.includes(platform)) out.push(platform);
  }
  return out;
}

function canonicalFormat(value) {
  if (typeof value !== 'string') return undefined;
  const text = value.toLowerCase();
  if (/jpe?g/.test(text)) return 'jpeg';
  if (/png/.test(text)) return 'png';
  return undefined;
}

function parseFormat(value, required = false) {
  if (value === undefined || value === '') {
    if (required) fail('缺少输出格式', 'OBJECT_INVALID_REF');
    return undefined;
  }
  const format = canonicalFormat(value);
  if (!format) fail(`输出格式仅支持 png 或 jpeg：${value}`, 'OBJECT_INVALID_REF');
  return format;
}

function parseJob(raw) {
  if (raw.includes(';')) fail('任务参数中不能出现未编码的分号', 'OBJECT_INVALID_REF');
  const fields = readFields(raw);
  const text = (fields.text ?? '').trim();
  if (!text) fail('缺少 text', 'OBJECT_INVALID_REF');
  const job = { text, brand: parseBrand(fields.brand ?? '') };
  const platforms = parsePlatforms(fields.platforms);
  if (platforms) job.platforms = platforms;
  const format = parseFormat(fields.format);
  if (format) job.format = format;
  return job;
}

function buildInput(job, overrides = {}) {
  const input = { text: job.text, brand: job.brand };
  const platforms = overrides.platforms ?? job.platforms;
  if (platforms && platforms.length) input.platforms = platforms;
  const format = overrides.format ?? job.format;
  if (format) input.format = format;
  return input;
}

function textOf(result) {
  if (typeof result?.content === 'string') return result.content;
  if (!Array.isArray(result?.content)) return '';
  return result.content
    .filter(block => block?.type === 'text' && typeof block.text === 'string')
    .map(block => block.text)
    .join('\n');
}

function upstreamFailure(result) {
  const message = textOf(result).slice(0, 500) || '上游工具返回错误';
  const authPattern = /auth|unauthor|token|401|403/i;
  const code = authPattern.test(message) ? 'OBJECT_AUTH_REQUIRED' : 'OBJECT_UNAVAILABLE';
  return Object.assign(new Error(message), { code });
}

function structuredOf(result) {
  const value = result?.structuredContent;
  if (value == null) return undefined;
  const nonEmpty = Array.isArray(value) ? value.length > 0 : Object.keys(value).length > 0;
  return nonEmpty ? value : undefined;
}

function jsonFromBlock(block) {
  if (block?.type !== 'text') return undefined;
  if (typeof block.text !== 'string') return undefined;
  return tryJson(block.text);
}

function parsePayload(result) {
  const structured = structuredOf(result);
  if (structured !== undefined) return structured;
  const blocks = Array.isArray(result?.content) ? result.content : [];
  for (const block of blocks) {
    const value = jsonFromBlock(block);
    if (value !== undefined) return value;
  }
  fail('上游未返回可解析的 JSON 结果', 'OBJECT_UNAVAILABLE');
}

async function callUpstream(input, ctx, signal) {
  const result = signal
    ? await ctx.mcp.call(TOOL, input, { signal })
    : await ctx.mcp.call(TOOL, input);
  if (result?.isError) throw upstreamFailure(result);
  return parsePayload(result);
}

function toItems(payload) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') fail('上游结果不是对象或数组', 'OBJECT_UNAVAILABLE');
  for (const key of ['items', 'results', 'data']) {
    if (Array.isArray(payload[key])) return payload[key];
  }
  return [payload];
}

function isHttpUrl(value) {
  return typeof value === 'string' && /^https?:\/\//i.test(value);
}

function urlOf(value) {
  if (isHttpUrl(value)) return value;
  if (!value || typeof value !== 'object') return null;
  for (const key of ['url', 'imageUrl', 'fileUrl', 'link']) {
    if (isHttpUrl(value[key])) return value[key];
  }
  return null;
}

function inferPlatform(hint) {
  if (!hint) return undefined;
  const ignored = new Set(['image', 'images', 'png', 'jpeg', 'jpg', 'webp']);
  const words = String(hint)
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(word => word && !ignored.has(word));
  return words.length ? words.join('-') : undefined;
}

function toImage(raw, hint = '') {
  const url = urlOf(raw);
  if (!url) return null;
  const meta = raw && typeof raw === 'object' ? raw : {};
  let format = canonicalFormat(firstDefined(meta.format, meta.type, meta.mimeType));
  if (!format) format = canonicalFormat(hint);
  if (!format) format = canonicalFormat(url);
  let platform = canonicalPlatform(firstDefined(meta.platform, meta.channel, meta.network));
  if (!platform) platform = inferPlatform(hint);
  return { ...meta, url, platform, format };
}

function imageEntries(item) {
  if (Array.isArray(item.images)) return item.images.map(raw => [raw, '']);
  if (item.images && typeof item.images === 'object') {
    return Object.entries(item.images).map(([key, raw]) => [raw, key]);
  }
  if (urlOf(item.images)) return [[item.images, '']];
  if (item.imageUrl) return [[{ url: item.imageUrl, platform: item.platform, format: item.format }, '']];
  if (item.platform && item.url) return [[item, '']];
  if (typeof item.mimeType === 'string' && item.mimeType.startsWith('image/')) return [[item, '']];
  return [];
}

function itemImages(item) {
  const out = [];
  for (const [raw, hint] of imageEntries(item)) {
    const image = toImage(raw, hint);
    if (image) out.push(image);
  }
  return out;
}

function itemPdfs(item) {
  const values = [item.pdfUrl, item.pdf, item.pdfFile];
  if (item.mimeType === 'application/pdf' || item.type === 'pdf') values.push(item);
  const out = [];
  for (const value of values) {
    const url = urlOf(value);
    if (!url) continue;
    const meta = value && typeof value === 'object' ? value : {};
    out.push({ ...meta, url });
  }
  return out;
}

function outputsOf(payload) {
  const items = toItems(payload);
  const images = [];
  const pdfs = [];
  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    images.push(...itemImages(item));
    pdfs.push(...itemPdfs(item));
  }
  return { items, images, pdfs };
}

function articleLink(jobRaw) {
  return { ref: `article=${jobRaw}`, text: '文案与全部生成结果' };
}

function pdfLink(jobRaw) {
  return { ref: `pdf=${jobRaw}`, text: '轮播 PDF' };
}

function imageLinks(jobRaw, images) {
  const links = {};
  for (const image of images) {
    const platform = canonicalPlatform(image.platform);
    const format = canonicalFormat(image.format);
    if (!platform || !format) continue;
    const key = `image_${platform}_${format}`;
    if (links[key]) continue;
    links[key] = {
      ref: `image=${jobRaw};${platform};${format}`,
      text: `${platform} ${format.toUpperCase()} 图片`,
    };
  }
  return links;
}

function articleData(job, images, pdfs) {
  return {
    text: job.text,
    brand: job.brand,
    platforms: job.platforms ?? null,
    format: job.format ?? null,
    images: images.map(image => ({ ...image })),
    pdf: pdfs.length ? { ...pdfs[0] } : null,
  };
}

async function resolveArticle(jobRaw, ctx, signal) {
  const job = parseJob(jobRaw);
  const payload = await callUpstream(buildInput(job), ctx, signal);
  const { images, pdfs } = outputsOf(payload);
  const links = imageLinks(jobRaw, images);
  if (pdfs.length) links.pdf = pdfLink(jobRaw);
  return { type: 'article', data: articleData(job, images, pdfs), links };
}

async function resolveImage(raw, ctx, signal) {
  const parts = raw.split(';');
  if (parts.length !== 3) fail('image 地址格式应为 <job>;<platform>;<format>', 'OBJECT_INVALID_REF');
  const [jobRaw, platformRaw, formatRaw] = parts;
  const job = parseJob(jobRaw);
  const platform = parsePlatform(platformRaw);
  const format = parseFormat(formatRaw, true);
  const input = buildInput(job, { platforms: [platform], format });
  const payload = await callUpstream(input, ctx, signal);
  const { images, pdfs } = outputsOf(payload);
  const hit = images.find(image =>
    canonicalPlatform(image.platform) === platform && canonicalFormat(image.format) === format);
  if (!hit) fail('上游结果中没有对应的平台与格式图片', 'OBJECT_NOT_FOUND');
  const data = { ...hit, platform, format };
  const links = { article: articleLink(jobRaw) };
  if (pdfs.length) links.pdf = pdfLink(jobRaw);
  return { type: 'image', data, links };
}

async function resolvePdf(jobRaw, ctx, signal) {
  const job = parseJob(jobRaw);
  const payload = await callUpstream(buildInput(job), ctx, signal);
  const { images, pdfs } = outputsOf(payload);
  if (!pdfs.length) fail('上游结果中没有轮播 PDF', 'OBJECT_NOT_FOUND');
  const links = imageLinks(jobRaw, images);
  links.article = articleLink(jobRaw);
  return { type: 'pdf', data: pdfs[0], links };
}

export async function resolve(address, { signal } = {}, ctx) {
  try {
    const match = /^(image|article|pdf)=(.+)$/s.exec(String(address ?? ''));
    if (!match) fail('未知对象地址', 'OBJECT_INVALID_REF');
    const [, type, raw] = match;
    if (type === 'article') return await resolveArticle(raw, ctx, signal);
    if (type === 'image') return await resolveImage(raw, ctx, signal);
    return await resolvePdf(raw, ctx, signal);
  } catch (err) {
    if (err && err.code) throw err;
    throw Object.assign(err instanceof Error ? err : new Error(String(err)), {
      code: 'OBJECT_UNAVAILABLE',
    });
  }
}
