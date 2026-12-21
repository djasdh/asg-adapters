const ADAPTER_ID = 'dev-wraps-email-89990a48';

const SOURCE = {
  contacts: 'wraps_list_contacts',
  domains: 'wraps_list_domains',
  accounts: 'wraps_list_aws_accounts',
};

const ROW_KEYS = {
  contact: ['contacts', 'items', 'results'],
  domain: ['domains', 'items', 'results'],
  account: ['accounts', 'awsAccounts', 'items', 'results'],
};

function failure(message, code) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function str(value) {
  return typeof value === 'string' ? value : '';
}

function oneLine(parts) {
  return parts
    .filter((part) => typeof part === 'string' && part.length > 0)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function resultText(result) {
  const content = result?.content;
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((part) => (typeof part?.text === 'string' ? part.text : ''))
    .join(' ')
    .trim();
}

function upstreamError(result) {
  const message = resultText(result) || '上游工具调用失败';
  const auth = /api[ _-]?key|unauthori[sz]ed|forbidden|credential|未授权|无权限|401|403/i.test(message);
  return failure(message, auth ? 'OBJECT_AUTH_REQUIRED' : 'UPSTREAM_ERROR');
}

async function invoke(ctx, source, args) {
  const result = await ctx.mcp.call(source, args);
  if (result?.isError) throw upstreamError(result);
  if (result?.structuredContent != null) return result.structuredContent;
  const text = resultText(result);
  if (!text) throw failure('上游未返回内容', 'UPSTREAM_ERROR');
  try {
    return JSON.parse(text);
  } catch {
    throw failure('上游响应不是有效 JSON', 'UPSTREAM_ERROR');
  }
}

function rowsOf(payload, type) {
  const keys = ROW_KEYS[type] || ['items'];
  let current = payload;
  for (let depth = 0; depth < 3 && current && typeof current === 'object'; depth += 1) {
    if (Array.isArray(current)) return current;
    const key = keys.find((name) => Array.isArray(current[name]));
    if (key) return current[key];
    current = current.data;
  }
  return [];
}

async function fetchRows(ctx, source, args, type) {
  const payload = await invoke(ctx, source, args);
  return rowsOf(payload, type);
}

function domainIdentity(row) {
  for (const key of ['identity', 'domain', 'domainName', 'name']) {
    const value = str(row?.[key]);
    if (value) return value;
  }
  return '';
}

function accountId(row) {
  const value = row?.id ?? row?.accountId;
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
}

function decodeValue(raw) {
  let value;
  try {
    value = decodeURIComponent(raw).trim();
  } catch {
    throw failure('地址编码无效', 'OBJECT_INVALID_REF');
  }
  if (!value) throw failure('地址为空', 'OBJECT_INVALID_REF');
  return value;
}

function findContact(rows, email) {
  const target = email.toLowerCase();
  return rows.find((row) => str(row?.email).toLowerCase() === target);
}

function findDomain(rows, identity) {
  const target = identity.toLowerCase();
  return rows.find((row) => domainIdentity(row).toLowerCase() === target);
}

function findAccount(rows, id) {
  return rows.find((row) => accountId(row) === id);
}

async function resolveContact(email, ctx) {
  if (!email.includes('@')) throw failure('联系人地址应为邮箱', 'OBJECT_INVALID_REF');
  const rows = await fetchRows(ctx, SOURCE.contacts, { search: email }, 'contact');
  const row = findContact(rows, email);
  if (!row) throw failure('未找到该联系人', 'OBJECT_NOT_FOUND');
  return { type: 'contact', data: row };
}

async function resolveDomain(identity, ctx) {
  const rows = await fetchRows(ctx, SOURCE.domains, { search: identity }, 'domain');
  const row = findDomain(rows, identity);
  if (!row) throw failure('未找到该发信身份', 'OBJECT_NOT_FOUND');
  return { type: 'domain', data: row };
}

async function resolveAccount(id, ctx) {
  const rows = await fetchRows(ctx, SOURCE.accounts, {}, 'account');
  const row = findAccount(rows, id);
  if (!row) throw failure('未找到该 AWS 账户', 'OBJECT_NOT_FOUND');
  return { type: 'account', data: row };
}

export async function resolve(address, _options, ctx) {
  const match = /^(contact|domain|account)=(.+)$/.exec(address);
  if (!match) throw failure('未知地址', 'OBJECT_INVALID_REF');
  const value = decodeValue(match[2]);
  if (match[1] === 'contact') return resolveContact(value, ctx);
  if (match[1] === 'domain') return resolveDomain(value, ctx);
  return resolveAccount(value, ctx);
}

function contactResults(outcome) {
  if (outcome.status !== 'fulfilled') return [];
  const results = [];
  for (const row of outcome.value) {
    const email = str(row?.email);
    if (email) {
      results.push({
        ref: `${ADAPTER_ID}@contact=${encodeURIComponent(email)}`,
        text: oneLine([email, str(row.firstName), str(row.lastName), str(row.status)]),
      });
    }
  }
  return results;
}

function domainResults(outcome) {
  if (outcome.status !== 'fulfilled') return [];
  const results = [];
  for (const row of outcome.value) {
    const identity = domainIdentity(row);
    if (identity) {
      results.push({
        ref: `${ADAPTER_ID}@domain=${encodeURIComponent(identity)}`,
        text: oneLine([
          identity,
          str(row.identityType),
          str(row.status),
          str(row.verificationStatus),
        ]),
      });
    }
  }
  return results;
}

function messageOf(error) {
  return error instanceof Error ? error.message : String(error);
}

function recallLimit(options) {
  const value = options?.recallLimit;
  return Number.isInteger(value) && value > 0 ? value : 20;
}

export const engine = {
  id: 'gateway.search:dev-wraps-email-89990a48',
  group: 'gateway.search',
  name: 'wraps-email',
  displayName: 'Wraps 联系人与发信域',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['alice@example.com', 'example.com'],
    },
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      const q = str(query).trim();
      if (!q) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: '查询不能为空' },
        };
      }

      const outcomes = await Promise.allSettled([
        fetchRows(ctx, SOURCE.contacts, { search: q }, 'contact'),
        fetchRows(ctx, SOURCE.domains, { search: q }, 'domain'),
      ]);

      const failed = outcomes.find((outcome) => outcome.status === 'rejected');
      if (failed) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: messageOf(failed.reason) },
        };
      }

      const results = [
        ...contactResults(outcomes[0]),
        ...domainResults(outcomes[1]),
      ].slice(0, recallLimit(options));

      return { ok: true, latencyMs: Date.now() - started, results };
    },
  },
};
