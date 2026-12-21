const ADAPTER_ID = 'fetter-e9f1b8cb';
const SOURCE = 'fetter_e9f1b8cb_is_vulnerable';
const MAX_NAME_LENGTH = 256;

const ECOSYSTEMS = new Set([
  'python',
  'npm',
  'cargo',
  'gha',
  'vscode',
  'go',
  'ruby',
  'php',
  'swift',
  'nuget',
  'pub',
  'hex',
]);

function invalidRef(message) {
  throw Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function parsePackageAddress(value) {
  const match = /^([a-z][a-z0-9-]*)\/([^\s#]+)$/.exec(String(value));
  if (!match) invalidRef('无效的包地址');
  const ecosystem = match[1];
  const spec = match[2];
  if (!ECOSYSTEMS.has(ecosystem)) invalidRef(`不支持的生态: ${ecosystem}`);
  if (spec.length > MAX_NAME_LENGTH) invalidRef('包名称或版本超过上游长度限制');
  return { ecosystem, spec };
}

function parseVulnerabilityAddress(value) {
  const text = String(value);
  const separator = text.lastIndexOf('#');
  if (separator <= 0 || separator === text.length - 1) invalidRef('无效的漏洞地址');
  const id = text.slice(separator + 1);
  if (id.length > 200 || /[\s#]/.test(id)) invalidRef('无效的漏洞编号');
  return { pkg: parsePackageAddress(text.slice(0, separator)), id };
}

function packageRef(pkg) {
  return `${ADAPTER_ID}@package=${pkg.ecosystem}/${pkg.spec}`;
}

function vulnerabilityRef(pkg, id) {
  return `${ADAPTER_ID}@vulnerability=${pkg.ecosystem}/${pkg.spec}#${id}`;
}

function failureText(response) {
  const blocks = response && Array.isArray(response.content) ? response.content : [];
  const block = blocks.find((item) => item && item.type === 'text' && typeof item.text === 'string');
  return block ? block.text : '';
}

function unpack(response) {
  if (!response || response.isError) {
    throw new Error(failureText(response) || 'Fetter 上游查询失败');
  }
  if (response.structuredContent && typeof response.structuredContent === 'object') {
    return response.structuredContent;
  }
  const blocks = Array.isArray(response.content) ? response.content : [];
  const block = blocks.find((item) => item && item.type === 'text' && typeof item.text === 'string');
  if (!block) throw new Error('Fetter 上游未返回可用数据');
  try {
    return JSON.parse(block.text);
  } catch {
    throw new Error('Fetter 上游返回的数据不是有效 JSON');
  }
}

async function loadPackage(pkg, ctx) {
  const response = await ctx.mcp.call(SOURCE, {
    name: pkg.spec,
    ecosystem: pkg.ecosystem,
  });
  const data = unpack(response);
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('Fetter 包查询结果格式异常');
  }
  if (!Array.isArray(data.vulnerabilities)) {
    throw new Error('Fetter 包查询结果缺少漏洞列表');
  }
  return data;
}

function vulnerabilityId(vulnerability) {
  if (!vulnerability || typeof vulnerability !== 'object') return null;
  return typeof vulnerability.id === 'string' && vulnerability.id ? vulnerability.id : null;
}

function linkName(id) {
  const safe = id.replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  return `vulnerability_${safe}`;
}

function buildPackageLinks(pkg, vulnerabilities) {
  const links = {};
  for (const vulnerability of vulnerabilities) {
    const id = vulnerabilityId(vulnerability);
    if (!id) throw new Error('Fetter 漏洞记录缺少 ID');
    const link = { ref: vulnerabilityRef(pkg, id) };
    if (typeof vulnerability.summary === 'string' && vulnerability.summary) {
      link.text = vulnerability.summary;
    }
    links[linkName(id)] = link;
  }
  return Object.keys(links).length ? links : undefined;
}

async function resolvePackage(address, ctx) {
  const pkg = parsePackageAddress(address);
  const data = await loadPackage(pkg, ctx);
  const links = buildPackageLinks(pkg, data.vulnerabilities);
  return links ? { type: 'package', data, links } : { type: 'package', data };
}

async function resolveVulnerability(address, ctx) {
  const { pkg, id } = parseVulnerabilityAddress(address);
  const data = await loadPackage(pkg, ctx);
  const vulnerability = data.vulnerabilities.find((item) => vulnerabilityId(item) === id);
  if (!vulnerability) {
    throw Object.assign(new Error(`未在 ${pkg.ecosystem}/${pkg.spec} 中找到漏洞 ${id}`), {
      code: 'OBJECT_NOT_FOUND',
    });
  }
  return {
    type: 'vulnerability',
    data: {
      ...vulnerability,
      package: {
        ecosystem: data.ecosystem,
        name: data.package,
        version: data.version,
      },
    },
    links: {
      package: { ref: packageRef(pkg) },
    },
  };
}

export async function resolve(address, _options, ctx) {
  const value = String(address ?? '');
  if (value.startsWith('package=')) return resolvePackage(value.slice(8), ctx);
  if (value.startsWith('vulnerability=')) return resolveVulnerability(value.slice(14), ctx);
  invalidRef('未知地址');
}
