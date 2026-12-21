const ADAPTER_ID = 'aim-workout-journal-74cd4135';
const SOURCE_PROGRAM = 'aim_workout_journal_get_program';
const SOURCE_SESSION = 'aim_workout_journal_get_session';

const AUTH_PATTERN = /401|unauthori[sz]ed|oauth|authenticate|authentication|sign[ -]?in|log[ -]?in|access token|invalid token/i;
const NOT_FOUND_PATTERN = /not found|no such|does not exist|404/i;
const LOG_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

function fail(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  throw error;
}

function clip(text, max = 300) {
  const value = String(text ?? '').replace(/\s+/g, ' ').trim();
  return value.length > max ? `${value.slice(0, max)}…` : value;
}

function contentText(result) {
  if (!result || !Array.isArray(result.content)) return '';
  return result.content
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join(' ');
}

function upstreamError(result) {
  const text = contentText(result);
  if (AUTH_PATTERN.test(text)) {
    fail('需要完成 AIm 的 OAuth 授权后才能读取', 'OBJECT_AUTH_REQUIRED');
  }
  if (NOT_FOUND_PATTERN.test(text)) {
    fail('上游对象不存在', 'OBJECT_NOT_FOUND');
  }
  fail(`上游读取失败${text ? `：${clip(text)}` : ''}`, 'UPSTREAM_ERROR');
}

function payloadOf(result) {
  if (!result || typeof result !== 'object') {
    fail('上游返回空响应', 'UPSTREAM_ERROR');
  }
  if (result.isError) upstreamError(result);
  if (result.structuredContent && typeof result.structuredContent === 'object') {
    return result.structuredContent;
  }
  const text = contentText(result).trim();
  if (!text) fail('上游返回空内容', 'OBJECT_NOT_FOUND');
  try {
    return JSON.parse(text);
  } catch {
    fail('上游返回内容不是有效 JSON', 'UPSTREAM_ERROR');
  }
}

function thrownError(error) {
  if (error && typeof error.code === 'string' && error.code.startsWith('OBJECT_')) {
    return error;
  }
  const text = String(error?.message ?? error ?? '');
  if (AUTH_PATTERN.test(text)) {
    return Object.assign(new Error('需要完成 AIm 的 OAuth 授权后才能读取'), {
      code: 'OBJECT_AUTH_REQUIRED',
    });
  }
  return Object.assign(new Error(`上游调用失败${text ? `：${clip(text)}` : ''}`), {
    code: 'UPSTREAM_ERROR',
  });
}

async function callUpstream(source, params, ctx) {
  let result;
  try {
    result = await ctx.mcp.call(source, params);
  } catch (error) {
    throw thrownError(error);
  }
  return payloadOf(result);
}

function assertRecord(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length === 0) {
    fail('上游未返回可用对象', 'OBJECT_NOT_FOUND');
  }
  return value;
}

async function resolveWorkout(address, ctx) {
  if (address !== 'workout=current') {
    fail('未知的训练计划地址，仅支持 workout=current', 'OBJECT_INVALID_REF');
  }
  const data = await callUpstream(SOURCE_PROGRAM, {}, ctx);
  return { type: 'workout', data: assertRecord(data) };
}

async function resolveLog(address, ctx) {
  const match = /^log=(.+)$/.exec(address);
  if (!match || !LOG_ID_PATTERN.test(match[1])) {
    fail('未知的训练日志地址', 'OBJECT_INVALID_REF');
  }
  const data = await callUpstream(SOURCE_SESSION, { session_id: match[1] }, ctx);
  return { type: 'log', data: assertRecord(data) };
}

export async function resolve(address, { signal, version }, ctx) {
  const value = String(address ?? '');
  if (value.startsWith('workout=')) return resolveWorkout(value, ctx);
  if (value.startsWith('log=')) return resolveLog(value, ctx);
  fail(`无法解析 ${ADAPTER_ID} 地址`, 'OBJECT_INVALID_REF');
}
