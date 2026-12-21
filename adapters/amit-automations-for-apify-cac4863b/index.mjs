const DATASET_PATH = /^(contact|dataset)=([^/]+)\/(\d+)$/;
const SUBTITLE_PATH = /^subtitle=([^/]+)\/(.+)$/;

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function textPart(result) {
  const content = result && result.content;
  if (!Array.isArray(content)) return '';
  const part = content.find((entry) => entry && entry.type === 'text' && typeof entry.text === 'string');
  return part ? part.text : '';
}

async function callTool(ctx, tool, args) {
  const result = await ctx.mcp.call(tool, args);
  if (!result || result.isError) {
    throw fail(textPart(result) || '上游工具调用失败', 'UPSTREAM_ERROR');
  }
  return result;
}

function jsonPayload(result) {
  if (result.structuredContent != null) return result.structuredContent;
  const text = textPart(result);
  if (!text) throw fail('上游返回为空', 'UPSTREAM_ERROR');
  try {
    return JSON.parse(text);
  } catch {
    throw fail('上游返回不是 JSON', 'UPSTREAM_ERROR');
  }
}

function datasetItems(payload) {
  if (Array.isArray(payload)) return payload;
  if (payload && Array.isArray(payload.items)) return payload.items;
  return null;
}

function firstItem(items) {
  if (!items) throw fail('上游响应缺少 items', 'UPSTREAM_ERROR');
  if (items.length === 0) throw fail('数据集条目不存在', 'OBJECT_NOT_FOUND');
  const item = items[0];
  if (!item || typeof item !== 'object' || Array.isArray(item)) {
    throw fail('上游数据集条目格式异常', 'UPSTREAM_ERROR');
  }
  return item;
}

function hasContactFields(item) {
  return Object.prototype.hasOwnProperty.call(item, 'salesEmail')
    || Object.prototype.hasOwnProperty.call(item, 'supportEmail');
}

async function fetchDatasetItem(datasetId, index, ctx) {
  if (!Number.isSafeInteger(index)) throw fail('数据集条目索引无效', 'OBJECT_INVALID_REF');
  const args = { datasetId, offset: index, limit: 1 };
  const result = await callTool(ctx, 'get_dataset_items', args);
  return firstItem(datasetItems(jsonPayload(result)));
}

function datasetObject(type, datasetId, index, item) {
  if (type === 'contact') {
    if (!hasContactFields(item)) throw fail('该条目不是联系人记录', 'OBJECT_NOT_FOUND');
    return {
      type: 'contact',
      data: item,
      links: {
        dataset: { ref: `dataset=${datasetId}/${index}`, text: '所在数据集条目' },
      },
    };
  }
  if (!hasContactFields(item)) return { type: 'dataset', data: item };
  return {
    type: 'dataset',
    data: item,
    links: {
      contact: { ref: `contact=${datasetId}/${index}`, text: '联系人记录' },
    },
  };
}

function recordPayload(result) {
  if (result.structuredContent != null) return result.structuredContent;
  const text = textPart(result);
  if (!text) throw fail('字幕记录不存在或为空', 'OBJECT_NOT_FOUND');
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function recordParts(payload) {
  const isWrapper = payload && typeof payload === 'object' && !Array.isArray(payload)
    && Object.prototype.hasOwnProperty.call(payload, 'value');
  if (!isWrapper) return { value: payload, contentType: null };
  const contentType = typeof payload.contentType === 'string' ? payload.contentType : null;
  return { value: payload.value, contentType };
}

function valueText(value) {
  if (value == null) return '';
  if (typeof value === 'string') return value;
  return JSON.stringify(value, null, 2);
}

function subtitleFormat(key) {
  const lower = key.toLowerCase();
  if (lower.endsWith('.srt')) return 'srt';
  if (lower.endsWith('.vtt')) return 'vtt';
  if (lower.endsWith('.txt')) return 'txt';
  return 'text';
}

async function resolveSubtitle(storeId, key, ctx) {
  const args = { keyValueStoreId: storeId, recordKey: key };
  const result = await callTool(ctx, 'get_key_value_store_record', args);
  const parts = recordParts(recordPayload(result));
  const content = valueText(parts.value);
  if (!content) throw fail('字幕记录为空', 'OBJECT_NOT_FOUND');
  return {
    type: 'subtitle',
    data: {
      storeId,
      key,
      format: subtitleFormat(key),
      contentType: parts.contentType,
      content,
    },
  };
}

export async function resolve(address, _options, ctx) {
  const datasetMatch = DATASET_PATH.exec(address);
  if (datasetMatch) {
    const index = Number(datasetMatch[3]);
    const item = await fetchDatasetItem(datasetMatch[2], index, ctx);
    return datasetObject(datasetMatch[1], datasetMatch[2], index, item);
  }

  const subtitleMatch = SUBTITLE_PATH.exec(address);
  if (subtitleMatch) {
    return resolveSubtitle(subtitleMatch[1], subtitleMatch[2], ctx);
  }

  throw fail('未知地址', 'OBJECT_INVALID_REF');
}
