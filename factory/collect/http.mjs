const BASE_DELAY_MS = 250;
const MAX_DELAY_MS = 30000;

function sleep(ms) {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function getHeader(response, name) {
  const headers = response?.headers;
  if (!headers) return null;
  if (typeof headers.get === 'function') {
    const value = headers.get(name);
    return value == null ? null : String(value);
  }
  const key = Object.keys(headers).find((item) => item.toLowerCase() === name.toLowerCase());
  const value = key ? headers[key] : null;
  return value == null ? null : String(value);
}

function isRateLimited403(response) {
  if (getHeader(response, 'x-ratelimit-remaining') === '0') return true;
  if (getHeader(response, 'retry-after') !== null) return true;
  return getHeader(response, 'x-ratelimit-limit') === '0';
}

function shouldRetry(response) {
  if (response.status === 429) return true;
  if (response.status === 403) return isRateLimited403(response);
  return response.status >= 500;
}

function parseRetryAfterMs(value) {
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const dateMs = Date.parse(value);
  if (Number.isFinite(dateMs)) return Math.max(0, dateMs - Date.now());
  return null;
}

function rateLimitResetMs(response) {
  const raw = getHeader(response, 'x-ratelimit-reset');
  if (!raw) return null;
  const seconds = Number(raw);
  if (!Number.isFinite(seconds)) return null;
  return Math.max(0, seconds * 1000 - Date.now());
}

function retryDelayMs(response, attempt) {
  const after = parseRetryAfterMs(getHeader(response, 'retry-after'));
  if (after !== null) return Math.min(after, MAX_DELAY_MS);
  const reset = rateLimitResetMs(response);
  if (reset !== null) return Math.min(reset, MAX_DELAY_MS);
  return Math.min(BASE_DELAY_MS * 2 ** attempt, MAX_DELAY_MS);
}

function backoffDelay(attempt) {
  return Math.min(BASE_DELAY_MS * 2 ** attempt, MAX_DELAY_MS);
}

async function makeHttpError(response, url) {
  let body = '';
  try {
    body = await response.text();
  } catch {
    body = '';
  }
  const suffix = body ? `: ${body.slice(0, 200)}` : '';
  const statusText = response.statusText ? ` ${response.statusText}` : '';
  const error = new Error(`HTTP ${response.status}${statusText} for ${url}${suffix}`);
  error.status = response.status;
  return error;
}

async function handleFailure(response, attempt, retries, url) {
  if (!shouldRetry(response)) throw await makeHttpError(response, url);
  if (attempt >= retries) throw await makeHttpError(response, url);
  await sleep(retryDelayMs(response, attempt));
}

function optionValue(options, key, fallback) {
  if (!options) return fallback;
  const value = options[key];
  if (value === undefined) return fallback;
  return value;
}

async function fetchOnce(url, fetchImpl, headers, attempt, retries) {
  let response;
  try {
    response = await fetchImpl(url, { headers, signal: AbortSignal.timeout(30000) });
  } catch (error) {
    if (attempt >= retries) throw error;
    await sleep(backoffDelay(attempt));
    return null;
  }
  if (response.ok) return response;
  await handleFailure(response, attempt, retries, url);
  return null;
}

export async function fetchWithRetry(url, options) {
  const fetchImpl = optionValue(options, 'fetchImpl', fetch);
  const headers = optionValue(options, 'headers', {});
  const retries = optionValue(options, 'retries', 4);
  for (let attempt = 0; ; attempt += 1) {
    const response = await fetchOnce(url, fetchImpl, headers, attempt, retries);
    if (response) return response;
  }
}

export async function fetchJson(url, options) {
  const response = await fetchWithRetry(url, options);
  return response.json();
}

export async function fetchText(url, options) {
  const response = await fetchWithRetry(url, options);
  return response.text();
}

export function githubHeaders(token, extra = {}) {
  const headers = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'asg-adapters-collector',
    ...extra,
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}
