const ADAPTER_ID = 'airnow-7f0fe732';
const TOOL_CURRENT = 'airnow_current_by_zip';
const TOOL_FORECAST = 'airnow_forecast_by_zip';
const ZIP_IN_TEXT = /\b(\d{5})\b/;

function invalidRef(message = '未知的 AirNow 地址') {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function notFound(message) {
  return Object.assign(new Error(message), { code: 'OBJECT_NOT_FOUND' });
}

function parseCurrent(address) {
  const zipMatch = /^air-quality=zip:(\d{5})$/.exec(address);
  if (zipMatch) return { kind: 'zip', zipCode: zipMatch[1] };

  const locationMatch = /^air-quality=lat:(-?\d+(?:\.\d+)?),lon:(-?\d+(?:\.\d+)?)$/.exec(address);
  if (!locationMatch) return null;

  const latitude = Number(locationMatch[1]);
  const longitude = Number(locationMatch[2]);
  if (latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) return null;
  return { kind: 'location', latitude, longitude };
}

function parseForecast(address) {
  const match = /^forecast=zip:(\d{5})$/.exec(address);
  return match ? match[1] : null;
}

function parsePayload(result) {
  if (result?.isError) {
    const text = (result.content ?? [])
      .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
      .map((part) => part.text)
      .join(' ')
      .trim();
    throw new Error(text || 'AirNow 上游工具返回错误');
  }

  if (result && result.structuredContent != null) return result.structuredContent;

  const text = (result?.content ?? [])
    .find((part) => part?.type === 'text' && typeof part.text === 'string')?.text;
  if (!text) throw new Error('AirNow 上游返回为空');

  try {
    return JSON.parse(text);
  } catch {
    throw new Error('AirNow 上游返回无法解析为 JSON');
  }
}

async function callUpstream(ctx, tool, args, signal) {
  const result = signal
    ? await ctx.mcp.call(tool, args, { signal })
    : await ctx.mcp.call(tool, args);
  return parsePayload(result);
}

function requireFound(data) {
  if (!data || typeof data !== 'object') throw new Error('AirNow 上游返回格式异常');
  if (data.found === true) return data;

  const detail = [data.reason, data.hint]
    .filter((value) => typeof value === 'string' && value)
    .join('：');
  throw notFound(detail || 'AirNow 未找到该位置对应的数据');
}

async function resolveCurrent(spec, signal, ctx) {
  const args = spec.kind === 'zip'
    ? { zip_code: spec.zipCode }
    : { latitude: spec.latitude, longitude: spec.longitude };
  const data = requireFound(await callUpstream(ctx, TOOL_CURRENT, args, signal));

  if (spec.kind !== 'zip') return { type: 'air-quality', data };

  return {
    type: 'air-quality',
    data,
    links: {
      forecast: {
        ref: `${ADAPTER_ID}@forecast=zip:${spec.zipCode}`,
        text: '该 ZIP 所在区域已发布的 AirNow 预报'
      }
    }
  };
}

async function resolveForecast(zipCode, signal, ctx) {
  const data = requireFound(
    await callUpstream(ctx, TOOL_FORECAST, { zip_code: zipCode }, signal)
  );
  return {
    type: 'forecast',
    data,
    links: {
      current: {
        ref: `${ADAPTER_ID}@air-quality=zip:${zipCode}`,
        text: '同一 ZIP 的最新当前空气质量'
      }
    }
  };
}

export async function resolve(address, { signal } = {}, ctx) {
  if (typeof address !== 'string') throw invalidRef();

  const current = parseCurrent(address);
  if (current) return resolveCurrent(current, signal, ctx);

  const forecastZip = parseForecast(address);
  if (forecastZip) return resolveForecast(forecastZip, signal, ctx);

  throw invalidRef();
}

export const engine = {
  id: 'gateway.search:airnow-7f0fe732',
  group: 'gateway.search',
  name: 'airnow-7f0fe732',
  displayName: 'AirNow 当前空气质量（按 ZIP）',
  capabilities: () => [
    {
      category: 'general',
      requiresQuery: true,
      examples: ['10001']
    }
  ],
  runtime: {
    kind: 'search',
    async search(query, options, ctx) {
      const started = Date.now();
      const match = ZIP_IN_TEXT.exec(String(query ?? ''));
      if (!match) return { ok: true, latencyMs: Date.now() - started, results: [] };

      const zipCode = match[1];
      try {
        const data = requireFound(
          await callUpstream(ctx, TOOL_CURRENT, { zip_code: zipCode }, options?.signal)
        );
        const text = `AirNow 当前空气质量 ZIP ${zipCode}：${JSON.stringify(data)}`;
        return {
          ok: true,
          latencyMs: Date.now() - started,
          results: [{ ref: `${ADAPTER_ID}@air-quality=zip:${zipCode}`, text }]
        };
      } catch (error) {
        if (error && error.code === 'OBJECT_NOT_FOUND') {
          return { ok: true, latencyMs: Date.now() - started, results: [] };
        }
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: { kind: 'api', message: error?.message || 'AirNow 查询失败' }
        };
      }
    }
  }
};
