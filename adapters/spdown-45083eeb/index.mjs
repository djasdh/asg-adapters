const ADAPTER = 'spdown-45083eeb';
const JOB_PREFIX = 'https://spdown.com/api/v1/jobs/';
const JOB_ID = /^[0-9a-f]{36}$/;
const SUBTITLE_JOB = /^job:([0-9a-f]{36}):(speech|ocr):(\d+)$/;
const STATUSES = new Set(['parsing', 'fetch', 'speech', 'ocr', 'done', 'failed']);
const PENDING = new Set(['parsing', 'fetch', 'speech', 'ocr']);
const MODES = new Set(['speech', 'ocr']);
const POLL_INTERVAL_MS = 5000;
const POLL_ATTEMPTS = 3;

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function invalidRef(message = '无法解析该对象地址') {
  return fail('OBJECT_INVALID_REF', message);
}

function upstreamError(message) {
  return fail('OBJECT_UPSTREAM', message);
}

function textOf(result) {
  if (!Array.isArray(result?.content)) return '';
  return result.content
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
}

function errorText(result) {
  const text = textOf(result);
  if (text) return text;
  const structured = result?.structuredContent;
  if (typeof structured?.error === 'string') return structured.error;
  return '上游调用失败';
}

function mapToolError(message) {
  const text = String(message || '上游调用失败');
  if (/unknown or expired job/i.test(text)) return fail('OBJECT_NOT_FOUND', '任务不存在或已过期');
  if (/invalid job ID|check the public link|choose info|provide a single public/i.test(text)) return invalidRef(text);
  if (/busy|rate limited/i.test(text)) return fail('OBJECT_RATE_LIMITED', text);
  return upstreamError(text);
}

function extractPayload(result) {
  const structured = result?.structuredContent;
  if (structured && typeof structured === 'object' && !Array.isArray(structured)) return structured;
  const text = textOf(result);
  if (!text) throw upstreamError('上游未返回任务内容');
  try {
    return JSON.parse(text);
  } catch {
    throw upstreamError('上游返回的任务内容不是 JSON');
  }
}

function validateDownloadUrl(job) {
  if (job.download_url === undefined || job.download_url === '') return;
  const expected = `https://spdown.com/media/jobs/${job.id}/video.mp4`;
  if (job.download_url !== expected) throw upstreamError('上游返回的下载地址无效');
}

function assertJob(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw upstreamError('上游返回的任务格式无效');
  if (typeof raw.id !== 'string' || !JOB_ID.test(raw.id)) throw upstreamError('上游返回的任务编号无效');
  if (!STATUSES.has(raw.status)) throw upstreamError('上游返回的任务状态无效');
  if (raw.status_url !== JOB_PREFIX + raw.id) throw upstreamError('上游返回的状态地址无效');
  validateDownloadUrl(raw);
  return raw;
}

async function callJob(tool, args, ctx) {
  let result;
  try {
    result = await ctx.mcp.call(tool, args);
  } catch (err) {
    throw upstreamError(`${tool} 调用失败：${err?.message || '未知错误'}`);
  }
  if (result?.isError) throw mapToolError(errorText(result));
  return assertJob(extractPayload(result));
}

function submitJob(url, action, ctx) {
  return callJob('submit_video', { url, action }, ctx);
}

function getJob(id, offset, ctx) {
  return callJob('get_video_job', { id, offset }, ctx);
}

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(fail('OBJECT_ABORTED', '读取已取消'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    function onAbort() {
      clearTimeout(timer);
      reject(fail('OBJECT_ABORTED', '读取已取消'));
    }
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function isPending(job) {
  return PENDING.has(job.status);
}

async function pollUntilSettled(start, get, signal) {
  let job = start;
  for (let attempt = 0; attempt < POLL_ATTEMPTS && isPending(job); attempt += 1) {
    await sleep(POLL_INTERVAL_MS, signal);
    job = await get(job.id);
  }
  return job;
}

function hasCredentialsOrPort(url) {
  return Boolean(url.username) || Boolean(url.password) || Boolean(url.port);
}

function assertVideoUrl(raw) {
  if (typeof raw !== 'string') throw invalidRef('作品链接无效');
  if (raw.length === 0 || raw.length > 4096) throw invalidRef('作品链接长度无效');
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw invalidRef('作品链接格式无效');
  }
  if (url.protocol !== 'https:') throw invalidRef('作品链接必须使用 HTTPS');
  if (hasCredentialsOrPort(url)) throw invalidRef('作品链接不能包含凭据或自定义端口');
  if (!url.hostname) throw invalidRef('作品链接缺少主机名');
  return raw;
}

function decodeVideoUrl(encoded) {
  let raw;
  try {
    raw = decodeURIComponent(encoded);
  } catch {
    throw invalidRef('作品链接编码无效');
  }
  return assertVideoUrl(raw);
}

function parseVideoAddress(address) {
  const value = address.slice('video='.length);
  if (!value.startsWith('job:')) return { kind: 'fresh', url: decodeVideoUrl(value) };
  const id = value.slice('job:'.length);
  if (!JOB_ID.test(id)) throw invalidRef('视频任务编号无效');
  return { kind: 'job', id };
}

function parseFreshSubtitle(encoded) {
  const separator = encoded.indexOf(':');
  if (separator <= 0) throw invalidRef('字幕地址缺少模式前缀');
  const mode = encoded.slice(0, separator);
  if (!MODES.has(mode)) throw invalidRef('字幕模式只能是 speech 或 ocr');
  return { kind: 'fresh', mode, url: decodeVideoUrl(encoded.slice(separator + 1)), offset: 0 };
}

function parseSubtitleAddress(address) {
  const value = address.slice('subtitle='.length);
  if (!value.startsWith('job:')) return parseFreshSubtitle(value);
  const match = SUBTITLE_JOB.exec(value);
  if (!match) throw invalidRef('字幕任务地址格式无效');
  const offset = Number(match[3]);
  if (!Number.isSafeInteger(offset)) throw invalidRef('字幕起始行偏移无效');
  return { kind: 'job', id: match[1], mode: match[2], offset };
}

function jobVideoRef(id) {
  return `${ADAPTER}@video=job:${id}`;
}

function subtitleRef(mode, url) {
  return `${ADAPTER}@subtitle=${mode}:${encodeURIComponent(url)}`;
}

function jobSubtitleRef(id, mode, offset) {
  return `${ADAPTER}@subtitle=job:${id}:${mode}:${offset}`;
}

function jobBase(job) {
  const data = { id: job.id, status: job.status, status_url: job.status_url };
  if (typeof job.expires_at === 'string') data.expires_at = job.expires_at;
  return data;
}

function copyFields(target, source, fields) {
  for (const key of fields) {
    const value = source[key];
    if (value !== undefined) target[key] = value;
  }
}

function videoData(job) {
  const data = { ...jobBase(job), action: 'info' };
  copyFields(data, job, ['platform', 'author', 'caption', 'format', 'download_url']);
  if (typeof job.error === 'string' && job.error !== '') data.error = job.error;
  return data;
}

function sanitizeLine(line) {
  if (!line || typeof line !== 'object') throw upstreamError('字幕行格式无效');
  if (!Number.isFinite(line.start) || !Number.isFinite(line.end) || typeof line.text !== 'string') {
    throw upstreamError('字幕行字段无效');
  }
  return { start: line.start, end: line.end, text: line.text };
}

function sanitizeLines(lines) {
  if (lines === undefined) return [];
  if (!Array.isArray(lines)) throw upstreamError('字幕页格式无效');
  return lines.map(sanitizeLine);
}

function subtitleData(job, mode) {
  const data = { ...jobBase(job), action: mode, lines: sanitizeLines(job.lines) };
  if (job.next_offset !== undefined) {
    if (!Number.isSafeInteger(job.next_offset) || job.next_offset < 1) {
      throw upstreamError('字幕下一页位置无效');
    }
    data.next_offset = job.next_offset;
  }
  if (typeof job.error === 'string' && job.error !== '') data.error = job.error;
  return data;
}

function objectResult(type, data, links) {
  return Object.keys(links).length > 0 ? { type, data, links } : { type, data };
}

function ensureJobAction(job, action) {
  if (typeof job.action === 'string' && job.action !== action) {
    throw invalidRef('任务类型与所请求的对象不匹配');
  }
}

function videoLinks(target, job) {
  if (isPending(job)) {
    return { next: { ref: jobVideoRef(job.id), text: '继续查询同一任务' } };
  }
  if (target.kind !== 'fresh') return {};
  return {
    speech: { ref: subtitleRef('speech', target.url), text: '该作品的普通话口播字幕' },
    ocr: { ref: subtitleRef('ocr', target.url), text: '该作品的画面中文字幕识别' }
  };
}

function subtitleLinks(target, job, data) {
  if (isPending(job)) {
    return {
      next: {
        ref: jobSubtitleRef(job.id, target.mode, target.offset),
        text: '继续查询同一任务的这一页'
      }
    };
  }
  if (data.next_offset === undefined) return {};
  return {
    next: {
      ref: jobSubtitleRef(job.id, target.mode, data.next_offset),
      text: '下一页字幕'
    }
  };
}

async function readVideo(target, signal, ctx) {
  const get = (id) => getJob(id, 0, ctx);
  let job = target.kind === 'job' ? await get(target.id) : await submitJob(target.url, 'info', ctx);
  job = await pollUntilSettled(job, get, signal);
  ensureJobAction(job, 'info');
  if (job.status === 'failed') throw fail('OBJECT_FAILED', job.error || '视频信息处理失败');
  return objectResult('video', videoData(job), videoLinks(target, job));
}

async function readSubtitle(target, signal, ctx) {
  const get = (id) => getJob(id, target.offset, ctx);
  let job = target.kind === 'job' ? await get(target.id) : await submitJob(target.url, target.mode, ctx);
  job = await pollUntilSettled(job, get, signal);
  ensureJobAction(job, target.mode);
  if (job.status === 'failed') throw fail('OBJECT_FAILED', job.error || '字幕处理失败');
  const data = subtitleData(job, target.mode);
  return objectResult('subtitle', data, subtitleLinks(target, job, data));
}

export async function resolve(address, { signal } = {}, ctx) {
  if (typeof address !== 'string') throw invalidRef();
  if (address.startsWith('video=')) return readVideo(parseVideoAddress(address), signal, ctx);
  if (address.startsWith('subtitle=')) return readSubtitle(parseSubtitleAddress(address), signal, ctx);
  throw invalidRef('未知对象类型，仅支持 video 或 subtitle');
}
