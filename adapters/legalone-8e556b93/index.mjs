const ADAPTER_ID = 'legalone-8e556b93';
const API_REF = `${ADAPTER_ID}@api=catalog`;
const PACKAGE_REF = `${ADAPTER_ID}@package=legalone-mcp`;

const PACKAGE_DATA = Object.freeze({
  id: 'io.github.mcp-dir/legalone-mcp',
  name: 'legalone-mcp',
  title: 'LegalOne',
  version: '0.1.0',
  repository: 'https://github.com/mcp-dir/legalone-mcp',
  remote: {
    type: 'streamable-http',
    url: 'https://api.mcp.ai/p_legalone'
  },
  description: 'LegalOne API 的 MCP 封装，覆盖诉讼、联系人、日程、任务、动态、文档、领域、服务类型和自定义字段。',
  authentication: 'LegalOne 使用 OAuth2 client_credentials，由 Thomson Reuters 按律所开通；托管 MCP 端提供 magic-link 登录。'
});

function fail(message, code) {
  return Object.assign(new Error(message), { code });
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function looksLikeAuthFailure(message) {
  return /(?:oauth|auth(?:entication|orization)?|unauthori[sz]ed|forbidden|invalid[_ -]?token|access[_ -]?token|login|permission|scope|\b401\b|\b403\b)/i.test(message);
}

function mapFailure(error) {
  if (error && typeof error === 'object' && typeof error.code === 'string' && error.code.startsWith('OBJECT_')) {
    return error;
  }
  const message = error instanceof Error ? error.message : String(error ?? '');
  if (looksLikeAuthFailure(message)) {
    return fail('上游需要有效授权，或当前授权无权访问该资源', 'OBJECT_AUTH_REQUIRED');
  }
  return fail(message ? `上游调用失败：${message}` : '上游调用失败', 'OBJECT_FETCH_FAILED');
}

function textContent(result) {
  const blocks = Array.isArray(result?.content) ? result.content : [];
  const block = blocks.find((item) => item && item.type === 'text' && typeof item.text === 'string');
  return block ? block.text : '';
}

function toObjectData(value) {
  return isObject(value) ? value : { value };
}

function metadataData(result) {
  if (!result || result.isError) {
    const detail = result ? textContent(result) : '';
    throw mapFailure(detail || 'legalone_metadata 返回错误');
  }

  if (result.structuredContent !== undefined && result.structuredContent !== null) {
    return toObjectData(result.structuredContent);
  }

  const text = textContent(result);
  if (!text) {
    throw fail('上游 legalone_metadata 未返回内容', 'OBJECT_FETCH_FAILED');
  }

  try {
    return toObjectData(JSON.parse(text));
  } catch {
    return { text };
  }
}

async function resolveApiCatalog(ctx) {
  let result;
  try {
    result = await ctx.mcp.call('legalone_metadata', {});
  } catch (error) {
    throw mapFailure(error);
  }
  return { type: 'api', data: metadataData(result) };
}

export async function resolve(address, options, ctx) {
  if (address === API_REF) {
    return resolveApiCatalog(ctx);
  }
  if (address === PACKAGE_REF) {
    return { type: 'package', data: { ...PACKAGE_DATA } };
  }
  throw fail('未知的 LegalOne 对象地址', 'OBJECT_INVALID_REF');
}
