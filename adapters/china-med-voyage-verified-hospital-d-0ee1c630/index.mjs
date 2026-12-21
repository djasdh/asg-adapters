const ADAPTER_ID = 'china-med-voyage-verified-hospital-d-0ee1c630';
const HOSPITAL_REF = /^hospital=([^&=]+)$/;

function makeError(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function oneLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function responseText(response) {
  const content = response && response.content;
  if (!Array.isArray(content)) return '';
  return content
    .map((part) => (part && typeof part.text === 'string' ? part.text : ''))
    .filter(Boolean)
    .join('\n');
}

function parsePayload(response) {
  if (response && response.structuredContent !== undefined && response.structuredContent !== null) {
    return response.structuredContent;
  }
  const text = responseText(response).trim();
  if (!text) throw makeError('上游返回空响应');
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function classifyMessage(message) {
  if (/unauthor|forbidden|auth|401|403|鉴权|授权/i.test(message)) {
    return 'OBJECT_AUTH_REQUIRED';
  }
  if (/not.?found|404|不存在|未找到/i.test(message)) {
    return 'OBJECT_NOT_FOUND';
  }
  return undefined;
}

async function callUpstream(ctx, tool, args) {
  let response;
  try {
    response = await ctx.mcp.call(tool, args);
  } catch (error) {
    const message = oneLine(error && error.message ? error.message : String(error));
    throw makeError(`上游调用 ${tool} 失败: ${message}`);
  }
  if (response && response.isError) {
    const message = oneLine(responseText(response) || '上游返回错误');
    throw makeError(message, classifyMessage(message));
  }
  return parsePayload(response);
}

function decodeHospitalId(address) {
  const match = HOSPITAL_REF.exec(address);
  if (!match) throw makeError('未知医院地址', 'OBJECT_INVALID_REF');
  let id;
  try {
    id = decodeURIComponent(match[1]).trim();
  } catch {
    throw makeError('医院标识编码无效', 'OBJECT_INVALID_REF');
  }
  if (!id) throw makeError('医院标识不能为空', 'OBJECT_INVALID_REF');
  return id;
}

function unwrapHospital(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
  const inner = payload.hospital;
  if (inner && typeof inner === 'object' && !Array.isArray(inner)) return inner;
  return payload;
}

export async function resolve(address, context, ctx) {
  const id = decodeHospitalId(address);
  const payload = await callUpstream(ctx, 'get_hospital', { id });
  const hospital = unwrapHospital(payload);
  if (!hospital || (!hospital.name && !hospital.hospital_name)) {
    throw makeError('未找到指定医院', 'OBJECT_NOT_FOUND');
  }
  return { type: 'hospital', data: hospital };
}

function rowsOf(payload) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') return [];
  for (const key of ['hospitals', 'results', 'items', 'data']) {
    const value = payload[key];
    if (Array.isArray(value)) return value;
    if (value && typeof value === 'object') {
      for (const nestedKey of ['hospitals', 'results', 'items']) {
        if (Array.isArray(value[nestedKey])) return value[nestedKey];
      }
    }
  }
  return [];
}

function rowId(row) {
  if (!row || typeof row !== 'object') return '';
  const value = row.id ?? row.hospital_id ?? row.slug;
  return value === undefined || value === null ? '' : oneLine(value);
}

function rowText(row) {
  const name = oneLine(row.name ?? row.hospital_name ?? row.title ?? '未命名医院');
  const parts = [name];
  const location = oneLine([row.city, row.province || row.region].filter(Boolean).join(' '));
  if (location) parts.push(location);
  const specialtyValue = row.specialties ?? row.specialty ?? row.departments;
  const specialties = Array.isArray(specialtyValue)
    ? specialtyValue.map(oneLine).filter(Boolean).join('、')
    : oneLine(specialtyValue);
  if (specialties) parts.push(specialties);
  const direct = row.insurance_direct_billing ?? row.direct_billing ?? row.directBilling ?? row.insurance;
  if (direct === true) parts.push('保险直付');
  if (typeof direct === 'string' && oneLine(direct)) parts.push(oneLine(direct));
  if (Array.isArray(direct) && direct.length) parts.push(`保险直付:${direct.map(oneLine).join('、')}`);
  return oneLine(parts.join(' | '));
}

function hospitalRef(id) {
  return `${ADAPTER_ID}@hospital=${encodeURIComponent(id)}`;
}

export const engine = {
  id: `gateway.search:${ADAPTER_ID}`,
  group: 'gateway.search',
  name: ADAPTER_ID,
  displayName: '中国认证医院目录',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['Beijing cardiology insurance direct billing', '上海 肿瘤 保险直付']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      const text = oneLine(query);
      if (!text) {
        return { ok: false, latencyMs: 0, error: { kind: 'api', message: '查询不能为空' } };
      }
      const requested = Number(options && options.recallLimit);
      const limit = Math.max(1, Math.min(Number.isFinite(requested) && requested > 0 ? requested : 10, 50));
      try {
        const payload = await callUpstream(ctx, 'search_hospitals', { query: text, limit });
        const results = rowsOf(payload)
          .map((row) => {
            const id = rowId(row);
            return id ? { ref: hospitalRef(id), text: rowText(row) } : null;
          })
          .filter(Boolean);
        return { ok: true, latencyMs: Date.now() - started, results };
      } catch (error) {
        const message = oneLine(error && error.message ? error.message : '搜索失败');
        return { ok: false, latencyMs: Date.now() - started, error: { kind: 'api', message } };
      }
    }
  }
};
