const ADAPTER_ID = 'notamet-db041211';

const FLIGHT_REF = /^flight=([A-Za-z0-9]{3,4})$/;
const ROUTE_REF = /^route=([A-Za-z0-9]{3,4})-([A-Za-z0-9]{3,4})$/;
const CLIMATE_REF = /^climate=([A-Za-z0-9]{3,4})(?:\/(0?[1-9]|1[0-2]))?$/;

function invalidRef() {
  return Object.assign(new Error('未知地址'), { code: 'OBJECT_INVALID_REF' });
}

function errorFromTool(result) {
  const blocks = Array.isArray(result && result.content) ? result.content : [];
  const message = blocks
    .map((block) => (block && typeof block.text === 'string' ? block.text : ''))
    .filter(Boolean)
    .join(' ') || '上游工具调用失败';
  const auth = /401|403|unauthor|forbidden|api[ _-]?key|missing bearer/i.test(message);
  const notFound = /404|not found|unknown station|unknown airport/i.test(message);
  const code = auth ? 'OBJECT_AUTH_REQUIRED' : notFound ? 'OBJECT_NOT_FOUND' : 'UPSTREAM_ERROR';
  return Object.assign(new Error(message), { code });
}

function decodeResult(result) {
  if (result && result.isError) throw errorFromTool(result);
  if (result && result.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }
  const blocks = Array.isArray(result && result.content) ? result.content : [];
  const textBlock = blocks.find((block) => block && block.type === 'text' && typeof block.text === 'string');
  if (!textBlock) throw new Error('上游未返回可解析内容');
  try {
    return JSON.parse(textBlock.text);
  } catch {
    return { text: textBlock.text };
  }
}

async function callUpstream(ctx, source, args) {
  const result = await ctx.mcp.call(source, args);
  return decodeResult(result);
}

async function resolveFlight(match, ctx) {
  const station = match[1].toUpperCase();
  const [metar, taf] = await Promise.all([
    callUpstream(ctx, 'notamet_metar', { station }),
    callUpstream(ctx, 'notamet_taf', { station })
  ]);
  return {
    type: 'flight',
    data: { station, metar, taf },
    links: {
      climate: {
        ref: `${ADAPTER_ID}@climate=${station}`,
        text: `${station} 气候常年值`
      }
    }
  };
}

async function resolveRoute(match, ctx) {
  const departure = match[1].toUpperCase();
  const arrival = match[2].toUpperCase();
  const briefing = await callUpstream(ctx, 'notamet_route', { departure, arrival });
  return {
    type: 'route',
    data: { departure, arrival, briefing },
    links: {
      departureClimate: {
        ref: `${ADAPTER_ID}@climate=${departure}`,
        text: `${departure} 气候常年值`
      },
      arrivalClimate: {
        ref: `${ADAPTER_ID}@climate=${arrival}`,
        text: `${arrival} 气候常年值`
      }
    }
  };
}

async function resolveClimate(match, ctx) {
  const station = match[1].toUpperCase();
  const month = match[2] ? match[2].padStart(2, '0') : null;
  const args = month ? { station, month } : { station };
  const normals = await callUpstream(ctx, 'notamet_climate', args);
  return {
    type: 'climate',
    data: { station, month, normals },
    links: {
      flight: {
        ref: `${ADAPTER_ID}@flight=${station}`,
        text: `${station} 当前 METAR/TAF`
      }
    }
  };
}

export async function resolve(address, _context, ctx) {
  const flight = FLIGHT_REF.exec(address);
  if (flight) return resolveFlight(flight, ctx);

  const route = ROUTE_REF.exec(address);
  if (route) return resolveRoute(route, ctx);

  const climate = CLIMATE_REF.exec(address);
  if (climate) return resolveClimate(climate, ctx);

  throw invalidRef();
}
