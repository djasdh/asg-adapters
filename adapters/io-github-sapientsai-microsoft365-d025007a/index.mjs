const ADAPTER_ID = 'io-github-sapientsai-microsoft365-d025007a';
const TOOL_SOURCE = 'sapients_ms365_graph_query';
const WRAPPER_KEYS = new Set(['data', 'result', 'response', 'content']);

const ITEM_BASES = {
  contact: '/me/contacts/',
  email: '/me/messages/',
  file: '/me/drive/items/',
};

const SELECT_FIELDS = {
  contact: 'id,displayName,givenName,surname,emailAddresses,businessPhones,mobilePhone,companyName,jobTitle,department,createdDateTime,lastModifiedDateTime',
  email: 'id,conversationId,internetMessageId,subject,from,toRecipients,ccRecipients,receivedDateTime,sentDateTime,bodyPreview,webLink,hasAttachments,importance,isRead',
  file: 'id,name,size,webUrl,createdDateTime,lastModifiedDateTime,file,folder,parentReference',
};

function adapterError(code, message) {
  return Object.assign(new Error(message), { code });
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isValidId(id) {
  return typeof id === 'string' && id.length > 0 && id.length <= 2048 && !/[\s\u0000-\u001f\u007f]/.test(id);
}

function clip(value, max) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

function firstText(...values) {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

function classifyText(raw) {
  const text = clip(raw, 300);
  if (/\b(401|403)\b|unauthor|forbidden|authentication|sign[\s-]?in|consent|AADSTS/i.test(text)) {
    return adapterError('OBJECT_AUTH_REQUIRED', `Microsoft 365 需要登录或授权：${text}`);
  }
  if (/\b404\b|not\s*found|itemNotFound|does not exist/i.test(text)) {
    return adapterError('OBJECT_NOT_FOUND', `Microsoft 365 未找到对象：${text}`);
  }
  return adapterError('OBJECT_UPSTREAM', `Microsoft 365 请求失败：${text}`);
}

function readText(result) {
  const blocks = Array.isArray(result?.content) ? result.content : [];
  const texts = [];
  for (const block of blocks) {
    if (block?.type === 'text' && typeof block.text === 'string') texts.push(block.text);
  }
  return texts.join('\n');
}

function extractPayload(result) {
  if (!isRecord(result)) throw adapterError('OBJECT_UPSTREAM', 'Microsoft 365 返回了无效响应');
  if (result.isError) throw classifyText(readText(result));
  if (result.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }
  const text = readText(result);
  if (!text) throw adapterError('OBJECT_UPSTREAM', 'Microsoft 365 返回了空响应');
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function unwrap(payload) {
  let value = payload;
  for (let depth = 0; depth < 3; depth += 1) {
    if (!isRecord(value)) return value;
    if (Array.isArray(value.value)) return value.value;
    const keys = Object.keys(value);
    const key = keys[0];
    if (keys.length !== 1 || !WRAPPER_KEYS.has(key)) return value;
    value = value[key];
  }
  return value;
}

function assertNoError(payload) {
  if (isRecord(payload) && payload.error) throw classifyText(JSON.stringify(payload.error));
  return payload;
}

async function graphGet(path, ctx, signal) {
  try {
    const options = signal ? { signal } : undefined;
    const result = await ctx.mcp.call(TOOL_SOURCE, { method: 'GET', endpoint: path }, options);
    return assertNoError(unwrap(extractPayload(result)));
  } catch (error) {
    if (typeof error?.code === 'string' && error.code.startsWith('OBJECT_')) throw error;
    throw classifyText(error?.message ?? String(error));
  }
}

function itemEndpoint(type, id) {
  return `${ITEM_BASES[type]}${encodeURIComponent(id)}?$select=${SELECT_FIELDS[type]}`;
}

export async function resolve(address, { signal }, ctx) {
  const match = /^(contact|email|file)=(.+)$/.exec(address);
  if (!match || !isValidId(match[2])) {
    throw adapterError('OBJECT_INVALID_REF', '无法识别的 Microsoft 365 对象地址');
  }
  const type = match[1];
  const data = await graphGet(itemEndpoint(type, match[2]), ctx, signal);
  if (!isRecord(data) || typeof data.id !== 'string') {
    throw adapterError('OBJECT_UPSTREAM', 'Microsoft 365 返回了无法识别的对象数据');
  }
  return { type, data };
}

function asArray(value) {
  if (Array.isArray(value)) return value;
  if (isRecord(value) && Array.isArray(value.value)) return value.value;
  return [];
}

function addressText(entry) {
  return isRecord(entry) ? firstText(entry.address) : '';
}

function senderLabel(item) {
  const sender = item.from?.emailAddress;
  if (!isRecord(sender)) return '未知';
  const name = firstText(sender.name, sender.address) || '未知';
  const address = firstText(sender.address);
  if (!address) return name;
  return name === address ? name : `${name} <${address}>`;
}

function formatEmail(item) {
  const subject = firstText(item.subject) || '(无主题)';
  const time = firstText(item.receivedDateTime, item.sentDateTime) || '未知';
  return clip(`邮件：${subject} | 发件人：${senderLabel(item)} | 时间：${time} | ${firstText(item.bodyPreview)}`, 400);
}

function formatContact(item) {
  const emails = asArray(item.emailAddresses).map(addressText).filter(Boolean).join(', ');
  const name = firstText(item.displayName) || '(无姓名)';
  const company = firstText(item.companyName) || '未知';
  const title = firstText(item.jobTitle) || '未知';
  return clip(`联系人：${name} | 邮箱：${firstText(emails) || '未知'} | 公司：${company} | 职位：${title}`, 400);
}

function formatFile(item) {
  const kind = item.folder ? '文件夹' : '文件';
  const size = Number.isFinite(item.size) ? `${item.size} 字节` : '未知大小';
  const name = firstText(item.name) || '(未命名)';
  const modified = firstText(item.lastModifiedDateTime) || '未知';
  return clip(`${kind}：${name} | 大小：${size} | 修改：${modified} | ${firstText(item.webUrl)}`, 400);
}

function formatText(type, item) {
  if (type === 'email') return formatEmail(item);
  if (type === 'contact') return formatContact(item);
  return formatFile(item);
}

function toRecord(type, item) {
  if (!isRecord(item) || !isValidId(item.id)) return null;
  return { ref: `${ADAPTER_ID}@${type}=${item.id}`, text: formatText(type, item) };
}

function contactMatches(contact, needle) {
  if (!isRecord(contact)) return false;
  const emails = asArray(contact.emailAddresses).map(addressText);
  const values = [contact.displayName, contact.givenName, contact.surname, contact.companyName, contact.jobTitle, ...emails];
  return values.some((value) => typeof value === 'string' && value.toLowerCase().includes(needle));
}

function messageSearchPath(query, top) {
  const escaped = query.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  const search = encodeURIComponent(`"${escaped}"`);
  return `/me/messages?$search=${search}&$top=${top}&$select=${SELECT_FIELDS.email}`;
}

function fileSearchPath(query, top) {
  const escaped = query.replace(/'/g, "''");
  return `/me/drive/root/search(q='${encodeURIComponent(escaped)}')?$top=${top}&$select=${SELECT_FIELDS.file}`;
}

async function searchEmails(query, top, ctx, signal) {
  const data = await graphGet(messageSearchPath(query, top), ctx, signal);
  return asArray(data).map((item) => toRecord('email', item)).filter(Boolean);
}

async function searchContacts(query, top, ctx, signal) {
  const fetchTop = Math.min(50, Math.max(10, top * 2));
  const path = `/me/contacts?$top=${fetchTop}&$select=${SELECT_FIELDS.contact}`;
  const data = await graphGet(path, ctx, signal);
  const needle = query.toLowerCase();
  const matches = asArray(data).filter((item) => contactMatches(item, needle));
  return matches.slice(0, top).map((item) => toRecord('contact', item)).filter(Boolean);
}

async function searchFiles(query, top, ctx, signal) {
  const data = await graphGet(fileSearchPath(query, top), ctx, signal);
  return asArray(data).map((item) => toRecord('file', item)).filter(Boolean);
}

function interleave(groups) {
  const merged = [];
  for (let index = 0; ; index += 1) {
    let added = false;
    for (const group of groups) {
      if (index < group.length) {
        merged.push(group[index]);
        added = true;
      }
    }
    if (!added) return merged;
  }
}

function clampTop(raw) {
  const value = Number(raw);
  if (!Number.isFinite(value)) return 10;
  return Math.min(50, Math.max(1, Math.floor(value)));
}

function searchFailure(startedAt, message) {
  return { ok: false, latencyMs: Date.now() - startedAt, error: { kind: 'api', message } };
}

function firstFailureMessage(failures) {
  const reason = failures[0]?.reason;
  return clip(reason?.message || '所有数据源均不可用', 300);
}

async function searchAll(query, top, ctx, signal) {
  const settled = await Promise.allSettled([
    searchEmails(query, top, ctx, signal),
    searchContacts(query, top, ctx, signal),
    searchFiles(query, top, ctx, signal),
  ]);
  const groups = settled.map((entry) => (entry.status === 'fulfilled' ? entry.value : []));
  const failures = settled.filter((entry) => entry.status === 'rejected');
  return { results: interleave(groups).slice(0, top), failures };
}

export const engine = {
  id: `gateway.search:${ADAPTER_ID}`,
  group: 'gateway.search',
  name: 'ms365',
  displayName: 'Microsoft 365',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['季度报告', '张三', '预算 2026'],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const startedAt = Date.now();
      const keyword = typeof query === 'string' ? query.trim() : '';
      if (!keyword) return searchFailure(startedAt, '搜索关键词不能为空');
      try {
        const top = clampTop(options?.recallLimit);
        const { results, failures } = await searchAll(keyword, top, ctx, options?.signal);
        if (results.length === 0 && failures.length === 3) {
          return searchFailure(startedAt, `Microsoft 365 搜索失败：${firstFailureMessage(failures)}`);
        }
        return { ok: true, latencyMs: Date.now() - startedAt, results };
      } catch (error) {
        return searchFailure(startedAt, `Microsoft 365 搜索失败：${clip(error?.message || String(error), 300)}`);
      }
    },
  },
};
