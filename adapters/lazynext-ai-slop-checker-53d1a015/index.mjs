const PROFILES = new Set(['default', 'strict', 'lenient']);
const JUDGE_STANCES = new Set(['audit', 'critique', 'craft-floor', 'polish', 'harden', 'distill']);
const SCAN_VERDICTS = new Set(['clean', 'light', 'moderate', 'heavy']);

const API_MODES = new Map([
  ['text', new Set(['text', 'profile', 'rewrite'])],
  ['html', new Set(['html', 'profile'])],
]);
const PROJECT_MODES = new Map([
  ['scan', new Set(['files', 'topFiles', 'profile'])],
]);
const JUDGE_INPUT_MODES = new Map([
  ['text', new Set(['text', 'mode'])],
  ['html', new Set(['html', 'mode'])],
  ['files', new Set(['files', 'mode'])],
]);
const REWRITE_MODES = new Map([
  ['text', new Set(['text'])],
]);

function invalid(message) {
  return Object.assign(new Error(message), { code: 'OBJECT_INVALID_REF' });
}

function upstreamFail(code, message) {
  return Object.assign(new Error(message), { code });
}

function resultText(res) {
  const content = res && res.content;
  if (!Array.isArray(content)) return '';
  const item = content.find((part) => part && part.type === 'text' && typeof part.text === 'string');
  return item ? item.text : '';
}

async function callTool(ctx, name, args) {
  let res;
  try {
    res = await ctx.mcp.call(name, args);
  } catch (err) {
    throw upstreamFail('UPSTREAM_ERROR', `上游调用失败：${err && err.message ? err.message : String(err)}`);
  }
  if (res && res.isError) {
    const message = resultText(res) || '上游工具返回错误';
    const code = /unauthor|forbidden|401|403|api[_ ]?key|token/i.test(message)
      ? 'OBJECT_AUTH_REQUIRED'
      : 'UPSTREAM_ERROR';
    throw upstreamFail(code, message);
  }
  let data = res && res.structuredContent;
  if (data === undefined || data === null) {
    const raw = resultText(res);
    try {
      data = JSON.parse(raw);
    } catch {
      throw upstreamFail('UPSTREAM_ERROR', '上游返回的内容不是 JSON');
    }
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw upstreamFail('UPSTREAM_ERROR', '上游响应不是对象');
  }
  return data;
}

function checkParams(params, allowed) {
  const seen = new Set();
  for (const [key] of params) {
    if (!allowed.has(key)) throw invalid(`不支持的查询参数：${key}`);
    if (seen.has(key)) throw invalid(`重复的查询参数：${key}`);
    seen.add(key);
  }
}

function parseMode(rest, allowedModes) {
  const at = rest.indexOf('?');
  if (at <= 0) throw invalid('缺少对象模式或查询参数');
  const mode = rest.slice(0, at);
  const allowed = allowedModes.get(mode);
  if (!allowed) throw invalid(`不支持的对象模式：${mode}`);
  const params = new URLSearchParams(rest.slice(at + 1));
  checkParams(params, allowed);
  return { mode, params };
}

function reqString(params, key) {
  const value = params.get(key);
  if (typeof value !== 'string' || value.length === 0) throw invalid(`缺少非空参数 ${key}`);
  return value;
}

function optEnum(params, key, allowed) {
  if (!params.has(key)) return undefined;
  const value = params.get(key);
  if (value === null || !allowed.has(value)) throw invalid(`参数 ${key} 取值无效`);
  return value;
}

function optBool(params, key) {
  if (!params.has(key)) return undefined;
  const value = params.get(key);
  if (value === 'true' || value === '1') return true;
  if (value === 'false' || value === '0') return false;
  throw invalid(`参数 ${key} 需为 true 或 false`);
}

function optTopFiles(params) {
  if (!params.has('topFiles')) return undefined;
  const raw = params.get('topFiles');
  if (!/^\d+$/.test(raw)) throw invalid('topFiles 需为 1 到 25 的整数');
  const value = Number(raw);
  if (value < 1 || value > 25) throw invalid('topFiles 需为 1 到 25 的整数');
  return value;
}

function parseFiles(params) {
  const raw = reqString(params, 'files');
  let value;
  try {
    value = JSON.parse(raw);
  } catch {
    throw invalid('files 不是合法 JSON 数组');
  }
  if (!Array.isArray(value) || value.length < 1 || value.length > 25) {
    throw invalid('files 需为 1 到 25 项的数组');
  }
  for (const item of value) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw invalid('files 的每一项需为对象');
    }
    if (Object.keys(item).some((key) => key !== 'name' && key !== 'text')) {
      throw invalid('files 的每一项只能包含 name 和 text');
    }
    if (typeof item.name !== 'string' || !item.name || item.name.length > 200 ||
        typeof item.text !== 'string' || !item.text) {
      throw invalid('files 的每一项需包含非空 name 与 text');
    }
  }
  return value;
}

function validateScan(data) {
  if (typeof data.engine !== 'string' || typeof data.version !== 'string' ||
      !Number.isInteger(data.score) || data.score < 0 || data.score > 100 ||
      !SCAN_VERDICTS.has(data.verdict) || typeof data.clean !== 'boolean' ||
      !Array.isArray(data.matches) || !Array.isArray(data.categories)) {
    throw upstreamFail('UPSTREAM_ERROR', '上游扫描报告格式不符合预期');
  }
  return data;
}

function validateProject(data) {
  if (typeof data.engine !== 'string' || typeof data.version !== 'string' ||
      !data.summary || typeof data.summary !== 'object' ||
      !Array.isArray(data.files) || !Array.isArray(data.topFiles) ||
      !Array.isArray(data.categories)) {
    throw upstreamFail('UPSTREAM_ERROR', '上游项目报告格式不符合预期');
  }
  return data;
}

function validateJudge(data) {
  if (typeof data.engine !== 'string' || typeof data.version !== 'string' ||
      !data.input || typeof data.input !== 'object' ||
      !data.mode || typeof data.mode !== 'object' ||
      !data.scan || typeof data.scan !== 'object' ||
      !Array.isArray(data.fiveQuestionReview) ||
      !data.craftFloor || typeof data.craftFloor !== 'object' ||
      typeof data.craftFloorMet !== 'boolean' ||
      !Array.isArray(data.refusalScaffolds) ||
      !data.summary || typeof data.summary !== 'object') {
    throw upstreamFail('UPSTREAM_ERROR', '上游审查报告格式不符合预期');
  }
  return data;
}

function validateRules(data) {
  if (typeof data.engine !== 'string' || typeof data.version !== 'string' ||
      !Number.isInteger(data.count) ||
      !Array.isArray(data.categories) || !Array.isArray(data.rules)) {
    throw upstreamFail('UPSTREAM_ERROR', '上游规则清单格式不符合预期');
  }
  return data;
}

function validateRewrite(data) {
  if (typeof data.text !== 'string' || typeof data.changed !== 'boolean' ||
      !Array.isArray(data.changes)) {
    throw upstreamFail('UPSTREAM_ERROR', '上游改写结果格式不符合预期');
  }
  return data;
}

async function readRules(rest, ctx) {
  if (rest !== 'all') throw invalid('rules 仅支持 rules=all');
  const data = validateRules(await callTool(ctx, 'slop_list_rules', {}));
  return { type: 'rules', data };
}

async function readApi(rest, ctx) {
  const { mode, params } = parseMode(rest, API_MODES);
  if (mode === 'text') {
    const args = { text: reqString(params, 'text') };
    const profile = optEnum(params, 'profile', PROFILES);
    if (profile !== undefined) args.profile = profile;
    if (optBool(params, 'rewrite') === true) args.rewrite = true;
    const data = validateScan(await callTool(ctx, 'slop_scan_text', args));
    return { type: 'api', data };
  }
  const args = { html: reqString(params, 'html') };
  const profile = optEnum(params, 'profile', PROFILES);
  if (profile !== undefined) args.profile = profile;
  const data = validateScan(await callTool(ctx, 'slop_scan_html', args));
  return { type: 'api', data };
}

async function readProject(rest, ctx) {
  const { params } = parseMode(rest, PROJECT_MODES);
  const args = { files: parseFiles(params) };
  const topFiles = optTopFiles(params);
  if (topFiles !== undefined) args.topFiles = topFiles;
  const profile = optEnum(params, 'profile', PROFILES);
  if (profile !== undefined) args.profile = profile;
  const data = validateProject(await callTool(ctx, 'slop_scan_project', args));
  return { type: 'project', data };
}

async function readJudge(rest, ctx) {
  const { mode, params } = parseMode(rest, JUDGE_INPUT_MODES);
  const args = {};
  if (mode === 'files') args.files = parseFiles(params);
  else args[mode] = reqString(params, mode);
  const stance = optEnum(params, 'mode', JUDGE_STANCES);
  if (stance !== undefined) args.mode = stance;
  const data = validateJudge(await callTool(ctx, 'slop_judge', args));
  return { type: 'judge', data };
}

async function readRewrite(rest, ctx) {
  const { params } = parseMode(rest, REWRITE_MODES);
  const data = validateRewrite(await callTool(ctx, 'slop_rewrite_text', {
    text: reqString(params, 'text'),
  }));
  return { type: 'rewrite', data };
}

export async function resolve(address, _options, ctx) {
  if (typeof address !== 'string' || address.length === 0 || address.length > 400000) {
    throw invalid('对象地址无效');
  }
  const at = address.indexOf('=');
  if (at <= 0) throw invalid('对象地址格式无效');
  const type = address.slice(0, at);
  const rest = address.slice(at + 1);
  switch (type) {
    case 'rules':
      return readRules(rest, ctx);
    case 'api':
      return readApi(rest, ctx);
    case 'project':
      return readProject(rest, ctx);
    case 'judge':
      return readJudge(rest, ctx);
    case 'rewrite':
      return readRewrite(rest, ctx);
    default:
      throw invalid(`未知对象类型：${type}`);
  }
}
