const ADAPTER_ID = 'china-workday-calendar-3fc06275';
const TOOL_NAME = 'cn_calendar_pkg_advisories';
const PACKAGE_PREFIX = 'package=';
const VULNERABILITY_PREFIX = 'vulnerability=';
const ECOSYSTEMS = new Set(['npm', 'PyPI', 'Go', 'crates.io', 'Maven']);

function failure(message, code) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function parsePackageSpec(spec) {
  const colon = spec.indexOf(':');
  const at = spec.lastIndexOf('@');
  if (colon <= 0) throw failure('无效的软件包地址：缺少生态系统', 'OBJECT_INVALID_REF');
  if (at <= colon + 1) throw failure('无效的软件包地址：缺少包名或版本', 'OBJECT_INVALID_REF');
  if (at === spec.length - 1) throw failure('无效的软件包地址：缺少版本号', 'OBJECT_INVALID_REF');
  const ecosystem = spec.slice(0, colon);
  const name = spec.slice(colon + 1, at);
  const version = spec.slice(at + 1);
  if (!ECOSYSTEMS.has(ecosystem)) throw failure('无效的软件包地址：不支持的生态系统', 'OBJECT_INVALID_REF');
  return { ecosystem, name, version };
}

function parseVulnerabilitySpec(body) {
  const slash = body.lastIndexOf('/');
  if (slash <= 0) throw failure('无效的漏洞地址：缺少软件包部分', 'OBJECT_INVALID_REF');
  if (slash === body.length - 1) throw failure('无效的漏洞地址：缺少公告 ID', 'OBJECT_INVALID_REF');
  const pkg = parsePackageSpec(body.slice(0, slash));
  let advisoryId;
  try {
    advisoryId = decodeURIComponent(body.slice(slash + 1));
  } catch {
    throw failure('无效的漏洞地址：公告 ID 编码错误', 'OBJECT_INVALID_REF');
  }
  if (!advisoryId) throw failure('无效的漏洞地址：缺少公告 ID', 'OBJECT_INVALID_REF');
  return { kind: 'vulnerability', ...pkg, advisoryId };
}

function parseAddress(address) {
  if (typeof address !== 'string') throw failure('无效地址', 'OBJECT_INVALID_REF');
  if (address.startsWith(PACKAGE_PREFIX)) {
    return { kind: 'package', ...parsePackageSpec(address.slice(PACKAGE_PREFIX.length)) };
  }
  if (address.startsWith(VULNERABILITY_PREFIX)) {
    return parseVulnerabilitySpec(address.slice(VULNERABILITY_PREFIX.length));
  }
  throw failure('未知的对象地址', 'OBJECT_INVALID_REF');
}

function textOf(value) {
  if (Array.isArray(value?.content)) {
    const chunks = [];
    for (const item of value.content) {
      if (item && typeof item.text === 'string') chunks.push(item.text);
    }
    if (chunks.length) return chunks.join(' ');
  }
  return typeof value?.message === 'string' ? value.message : '';
}

function isPaymentText(text) {
  return /x402|payment required|\b402\b|payment link/i.test(text);
}

function upstreamError(source) {
  const message = textOf(source) || String(source ?? '');
  if (isPaymentText(message)) {
    return failure('上游免费额度已用尽或要求 x402 支付，无法读取', 'OBJECT_AUTH_REQUIRED');
  }
  const detail = message ? `：${message.slice(0, 300)}` : '';
  return failure(`上游 package_advisories 调用失败${detail}`, 'OBJECT_UPSTREAM_ERROR');
}

function readPayload(response) {
  if (response.structuredContent && typeof response.structuredContent === 'object') {
    return response.structuredContent;
  }
  const text = textOf(response);
  if (!text) throw failure('上游未返回可解析的数据', 'OBJECT_UPSTREAM_ERROR');
  try {
    return JSON.parse(text);
  } catch {
    throw failure('上游返回的正文不是合法 JSON', 'OBJECT_UPSTREAM_ERROR');
  }
}

function isAdvisoryData(data) {
  return Boolean(data) && typeof data === 'object' && Array.isArray(data.advisories);
}

async function fetchAdvisories(target, context) {
  let response;
  try {
    response = await context.mcp.call(TOOL_NAME, {
      ecosystem: target.ecosystem,
      name: target.name,
      version: target.version
    });
  } catch (error) {
    throw upstreamError(error);
  }
  if (!response || typeof response !== 'object') {
    throw failure('上游未返回有效响应', 'OBJECT_UPSTREAM_ERROR');
  }
  if (response.isError) throw upstreamError(response);
  const data = readPayload(response);
  if (!isAdvisoryData(data)) throw failure('上游响应缺少 advisories 数组', 'OBJECT_UPSTREAM_ERROR');
  return data;
}

function buildPackage(target, data) {
  const links = {};
  for (const advisory of data.advisories) {
    if (!advisory || typeof advisory.id !== 'string' || !advisory.id) continue;
    const ref = `${ADAPTER_ID}@vulnerability=${target.ecosystem}:${target.name}@${target.version}/${encodeURIComponent(advisory.id)}`;
    const link = { ref };
    if (typeof advisory.summary === 'string' && advisory.summary) link.text = advisory.summary;
    links[advisory.id] = link;
  }
  const result = { type: 'package', data };
  if (Object.keys(links).length) result.links = links;
  return result;
}

function matchesAdvisory(advisory, advisoryId) {
  if (!advisory || typeof advisory !== 'object') return false;
  if (advisory.id === advisoryId) return true;
  return Array.isArray(advisory.aliases) && advisory.aliases.includes(advisoryId);
}

function buildVulnerability(target, data) {
  const advisory = data.advisories.find((item) => matchesAdvisory(item, target.advisoryId));
  if (!advisory) throw failure(`未找到漏洞公告 ${target.advisoryId}`, 'OBJECT_NOT_FOUND');
  const packageRef = `${ADAPTER_ID}@package=${target.ecosystem}:${target.name}@${target.version}`;
  return {
    type: 'vulnerability',
    data: {
      ecosystem: target.ecosystem,
      name: target.name,
      version: target.version,
      ...advisory
    },
    links: {
      package: {
        ref: packageRef,
        text: `${target.ecosystem}:${target.name}@${target.version}`
      }
    }
  };
}

export async function resolve(address, _options, context) {
  const target = parseAddress(address);
  const data = await fetchAdvisories(target, context);
  if (target.kind === 'package') return buildPackage(target, data);
  return buildVulnerability(target, data);
}
