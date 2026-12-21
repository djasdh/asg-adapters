const ADAPTER_ID = 'renderdeck-7467365d';
const SOURCE = 'renderdeck_7467365d_list_themes';
const THEME_ADDRESS = /^theme=([a-z0-9][a-z0-9_-]*)$/;
const THEME_ID = /^[a-z0-9][a-z0-9_-]*$/;

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  throw error;
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function contentText(result) {
  const content = result?.content;
  if (!Array.isArray(content)) return '';
  const textItem = content.find((item) => item?.type === 'text' && typeof item.text === 'string');
  return textItem ? textItem.text : '';
}

function readResult(result) {
  if (result?.isError) {
    const detail = contentText(result);
    fail(detail ? `RenderDeck 返回错误：${detail}` : 'RenderDeck 返回错误', 'OBJECT_UPSTREAM_ERROR');
  }
  if (isObject(result?.structuredContent)) return result.structuredContent;
  const raw = contentText(result).trim();
  if (!raw) fail('RenderDeck 未返回内容', 'OBJECT_INVALID_RESPONSE');
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(raw);
  const text = fenced ? fenced[1] : raw;
  try {
    return JSON.parse(text);
  } catch {
    fail('RenderDeck 返回内容无法解析为 JSON', 'OBJECT_INVALID_RESPONSE');
  }
}

function formatsOf(value) {
  const formats = value?.formats ?? value?.supported_formats ?? value?.supportedFormats;
  return Array.isArray(formats) || isObject(formats) ? formats : undefined;
}

function withId(id, item) {
  if (typeof item === 'string') return { id, description: item };
  return isObject(item) ? { id, ...item } : { id };
}

function holderFrom(value) {
  if (Array.isArray(value)) return { source: value };
  if (!isObject(value)) return null;
  for (const key of ['themes', 'items']) {
    const themes = value[key];
    if (Array.isArray(themes)) return { source: themes, formats: formatsOf(value) };
    if (isObject(themes)) {
      return {
        source: Object.entries(themes).map(([id, item]) => withId(id, item)),
        formats: formatsOf(value)
      };
    }
  }
  return null;
}

function themeHolder(payload) {
  if (Array.isArray(payload)) return { source: payload };
  if (!isObject(payload)) return null;
  const direct = holderFrom(payload);
  if (direct) return direct;
  for (const key of ['data', 'result']) {
    const nested = payload[key];
    if (Array.isArray(nested) || isObject(nested)) {
      const found = themeHolder(nested);
      if (found) return found;
    }
  }
  return null;
}

function identifierOf(raw) {
  if (typeof raw === 'string') return raw.trim();
  if (!isObject(raw)) return null;
  const value = raw.id ?? raw.slug ?? raw.key;
  return typeof value === 'string' ? value.trim() : null;
}

function normalizeTheme(raw, sharedFormats) {
  const id = identifierOf(raw);
  if (!id || !THEME_ID.test(id)) return null;
  const theme = isObject(raw) ? { ...raw, id } : { id };
  const formats = formatsOf(raw) ?? sharedFormats;
  if (formats !== undefined) theme.formats = formats;
  return theme;
}

function normalizeThemes(holder) {
  const seen = new Set();
  const themes = [];
  for (const raw of holder.source) {
    const theme = normalizeTheme(raw, holder.formats);
    if (!theme || seen.has(theme.id)) continue;
    seen.add(theme.id);
    themes.push(theme);
  }
  return themes;
}

async function fetchThemes(ctx) {
  const result = await ctx.mcp.call(SOURCE, {});
  return themeHolder(readResult(result));
}

function toItem(theme) {
  const label = theme.name ?? theme.title ?? theme.label;
  const text = typeof label === 'string' && label.trim() ? label.trim() : theme.id;
  return { ref: `${ADAPTER_ID}@theme=${theme.id}`, text };
}

export async function resolve(address, _options, ctx) {
  const match = THEME_ADDRESS.exec(address);
  const wantsList = address === 'themes';
  if (!match && !wantsList) fail('未知地址', 'OBJECT_INVALID_REF');
  const holder = await fetchThemes(ctx);
  if (!holder) fail('RenderDeck 主题响应格式无法识别', 'OBJECT_INVALID_RESPONSE');
  const themes = normalizeThemes(holder);
  if (!themes.length) fail('RenderDeck 未返回可识别的主题', 'OBJECT_INVALID_RESPONSE');
  if (wantsList) return { type: 'collection', data: { items: themes.map(toItem) } };
  const theme = themes.find((item) => item.id === match[1]);
  if (!theme) fail(`主题 ${match[1]} 不存在`, 'OBJECT_NOT_FOUND');
  return { type: 'theme', data: theme };
}
