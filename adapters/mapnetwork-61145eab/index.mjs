const ADAPTER = 'mapnetwork-61145eab';
const PREFIX = 'map=';
const BASE = 'https://mapnetwork.app';

const DOWNLOAD_RE = /^Download:\s*(\S+)/m;
const EDITOR_RE = /^Open in editor:\s*(\S+)/m;
const VIEW3D_RE = /^View 3D[^:]*:\s*(\S+)/m;
const DATA_KEY_RE = /\bdataKey(?:=|:\s*)([A-Za-z0-9_-]+)/;

function fail(message, code) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function decodePart(raw, label) {
  let text;
  try {
    text = decodeURIComponent(raw);
  } catch {
    throw fail(`${label} 的 URL 编码无效`, 'OBJECT_INVALID_REF');
  }
  if (!text.trim()) throw fail(`${label} 不能为空`, 'OBJECT_INVALID_REF');
  return text.trim();
}

function parseRoute(raw) {
  const parts = raw.split(',');
  if (parts.length !== 3) {
    throw fail('路线地址应为 route=起点,终点,walking|driving', 'OBJECT_INVALID_REF');
  }
  const from = decodePart(parts[0], '路线起点');
  const to = decodePart(parts[1], '路线终点');
  const mode = parts[2];
  if (mode !== 'walking' && mode !== 'driving') {
    throw fail('路线 mode 只能是 walking 或 driving', 'OBJECT_INVALID_REF');
  }
  return { kind: 'route', from, to, mode };
}

function parseMarkers(raw) {
  const markers = raw
    .split('|')
    .map((part, index) => ({ label: decodePart(part, `第 ${index + 1} 个标记`) }));
  return { kind: 'markers', markers };
}

function isMapAddress(address) {
  return typeof address === 'string' && address.startsWith(PREFIX);
}

function parseAddress(address) {
  if (!isMapAddress(address)) {
    throw fail('未知地址', 'OBJECT_INVALID_REF');
  }
  const spec = address.slice(PREFIX.length);
  if (spec.startsWith('place=')) {
    return { kind: 'place', place: decodePart(spec.slice(6), '地名') };
  }
  if (spec.startsWith('route=')) return parseRoute(spec.slice(6));
  if (spec.startsWith('markers=')) return parseMarkers(spec.slice(8));
  if (spec.startsWith('dataKey=')) {
    return { kind: 'dataKey', dataKey: decodePart(spec.slice(8), 'dataKey') };
  }
  throw fail('未知地址', 'OBJECT_INVALID_REF');
}

function buildGeneration(request) {
  if (request.kind === 'place') {
    return { tool: 'generate_map', args: { place: request.place } };
  }
  if (request.kind === 'route') {
    return {
      tool: 'generate_route_map',
      args: { from: request.from, to: request.to, mode: request.mode }
    };
  }
  return { tool: 'generate_markers_map', args: { markers: request.markers } };
}

function publicRequest(request) {
  if (request.kind === 'place') {
    return { kind: 'place', place: request.place };
  }
  if (request.kind === 'route') {
    return {
      kind: 'route',
      from: request.from,
      to: request.to,
      mode: request.mode
    };
  }
  if (request.kind === 'markers') {
    return { kind: 'markers', markers: request.markers };
  }
  return { kind: 'dataKey', dataKey: request.dataKey };
}

function textOf(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  const item = content.find(
    (entry) => entry && entry.type === 'text' && typeof entry.text === 'string'
  );
  return item ? item.text : '';
}

function imageOf(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  const item = content.find((entry) => entry && entry.type === 'image');
  if (!item || typeof item.data !== 'string') return null;
  const mimeType = typeof item.mimeType === 'string' ? item.mimeType : 'image/png';
  return { mimeType, data: item.data };
}

function dataKeyOf(text) {
  const match = DATA_KEY_RE.exec(text);
  return match ? match[1] : null;
}

function matchUrl(text, pattern) {
  const match = pattern.exec(text);
  return match ? match[1] : null;
}

function stateOf(result) {
  const text = textOf(result);
  return { text, image: imageOf(result), dataKey: dataKeyOf(text) };
}

function hasSuccessLinks(text) {
  return Boolean(matchUrl(text, DOWNLOAD_RE) && matchUrl(text, EDITOR_RE));
}

function isReady(state) {
  return Boolean(state.image) || hasSuccessLinks(state.text);
}

function mergeState(previous, next) {
  return {
    text: next.text || previous.text,
    image: next.image || previous.image,
    dataKey: next.dataKey || previous.dataKey
  };
}

function upstreamError(result) {
  const message = textOf(result) || '上游调用失败';
  const missing = /Map generation failed|Request rejected|Download failed \(404\)/.test(message);
  return fail(message, missing ? 'OBJECT_NOT_FOUND' : 'OBJECT_UPSTREAM_ERROR');
}

async function completeOnce(state, ctx) {
  if (isReady(state) || !state.dataKey) return state;
  const result = await ctx.mcp.call('download_map', { data_key: state.dataKey });
  if (result?.isError) throw upstreamError(result);
  return mergeState(state, stateOf(result));
}

function readyData(request, state) {
  return {
    kind: request.kind,
    request: publicRequest(request),
    status: 'ready',
    dataKey: state.dataKey ?? null,
    image: state.image,
    urls: {
      download: matchUrl(state.text, DOWNLOAD_RE),
      editor: matchUrl(state.text, EDITOR_RE),
      view3d: matchUrl(state.text, VIEW3D_RE)
    }
  };
}

function pendingData(request, dataKey) {
  const query = encodeURIComponent(dataKey);
  return {
    kind: request.kind,
    request: publicRequest(request),
    status: 'pending',
    dataKey,
    image: null,
    urls: {
      download: `${BASE}/download?dataKey=${query}`,
      editor: `${BASE}/generate?dataKey=${query}`,
      view3d: `${BASE}/view3d?dataKey=${query}`
    }
  };
}

async function toMapObject(request, first, ctx) {
  const initial = stateOf(first);
  const state = request.kind === 'dataKey' ? initial : await completeOnce(initial, ctx);
  if (isReady(state)) return { type: 'map', data: readyData(request, state) };
  if (!state.dataKey) {
    throw fail('上游未返回 dataKey，无法继续读取地图', 'OBJECT_UPSTREAM_ERROR');
  }
  const ref = `${ADAPTER}@map=dataKey=${encodeURIComponent(state.dataKey)}`;
  return {
    type: 'map',
    data: pendingData(request, state.dataKey),
    links: { result: { ref, text: '地图仍在生成，继续读取该地图' } }
  };
}

function callFor(request, ctx) {
  if (request.kind === 'dataKey') {
    return ctx.mcp.call('download_map', { data_key: request.dataKey });
  }
  const generation = buildGeneration(request);
  return ctx.mcp.call(generation.tool, generation.args);
}

export async function resolve(address, params, ctx) {
  const request = parseAddress(address);
  const first = await callFor(request, ctx);
  if (first?.isError) throw upstreamError(first);
  return toMapObject(request, first, ctx);
}
