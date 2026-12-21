function invalidRef() {
  return Object.assign(new Error('地址格式无效'), { code: 'OBJECT_INVALID_REF' });
}

function decodePart(value) {
  try {
    const decoded = decodeURIComponent(value);
    if (!decoded) throw invalidRef();
    return decoded;
  } catch {
    throw invalidRef();
  }
}

function parseContent(result) {
  const text = result?.content?.find?.(item => item?.type === 'text')?.text;
  if (typeof text !== 'string') throw new Error('上游返回缺少结构化内容');
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('上游返回不是有效 JSON');
  }
}

async function callTool(ctx, tool, args) {
  const result = await ctx.mcp.call(tool, args);
  if (result?.isError) {
    const detail = result?.content?.find?.(item => item?.type === 'text')?.text ?? '未知错误';
    throw new Error(`上游工具 ${tool} 调用失败: ${detail}`);
  }
  const data = result?.structuredContent ?? parseContent(result);
  if (!data || typeof data !== 'object') throw new Error(`上游工具 ${tool} 返回了无法解析的数据`);
  return data;
}

async function resolveForm(speciesPart, namePart, ctx) {
  const species = decodePart(speciesPart);
  const name = decodePart(namePart);
  const data = await callTool(ctx, 'dusk_reborn_get_pokedex_variants', { species });
  if (!Array.isArray(data.variants)) throw new Error('上游图鉴响应缺少 variants');
  const variant = data.variants.find(item => item?.name === name);
  if (!variant) throw Object.assign(new Error(`未找到形态 ${name}`), { code: 'OBJECT_NOT_FOUND' });
  return {
    type: 'form',
    data: {
      ...variant,
      species: data.species ?? species,
      dex_number: data.dex_number
    }
  };
}

async function resolvePrice(namePart, ctx) {
  const name = decodePart(namePart);
  const data = await callTool(ctx, 'dusk_reborn_get_pokemon_price', { name });
  if (typeof data.display_name !== 'string' || !data.display_name) {
    throw new Error('上游价格响应缺少 display_name');
  }
  return { type: 'price', data };
}

export async function resolve(address, _options, ctx) {
  if (typeof address !== 'string') throw invalidRef();
  const formMatch = /^form=([^/]+)\/(.+)$/.exec(address);
  if (formMatch) return resolveForm(formMatch[1], formMatch[2], ctx);
  const priceMatch = /^price=(.+)$/.exec(address);
  if (priceMatch) return resolvePrice(priceMatch[1], ctx);
  throw invalidRef();
}
