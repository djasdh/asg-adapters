import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseCommunity, syncRegistry } from '../factory/collect.mjs';

const REGISTRY_ORIGIN = 'https://registry.modelcontextprotocol.io';
const RFC3339 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

const COMMUNITY_MARKDOWN = [
  '# Awesome MCP Servers',
  '',
  '## Search',
  '- [Brave Search](https://github.com/brave/brave-search-mcp) - Web search.',
  '- [Exa](https://github.com/exa-labs/exa-mcp-server) - Semantic search.',
  '',
  '## Databases',
  '- [Postgres](https://github.com/crystaldba/postgres-mcp) - PostgreSQL access.',
  '- [Brave Mirror](https://github.com/brave/brave-search-mcp) - Duplicate entry.',
  '',
  '## Browser Automation',
  '- [Playwright](https://github.com/microsoft/playwright-mcp) - Browser control.',
  '- [External](https://example.com/acme/not-github) - Not a GitHub repository.',
].join('\n');

function serverEntry(name, version = '1.0.0') {
  const slug = name.split('/')[1];
  return {
    server: {
      name,
      version,
      description: `${slug} search server`,
      repository: { url: `https://github.com/acme/${slug}`, source: 'github' },
    },
    _meta: {
      'io.modelcontextprotocol.registry/official': {
        status: 'active',
        publishedAt: '2025-12-01T00:00:00.000Z',
        updatedAt: '2025-12-01T00:00:00.000Z',
        isLatest: true,
      },
    },
  };
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function urlOf(input) {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

function createFetch(queue, calls) {
  return async (input) => {
    calls.push(urlOf(input));
    const next = queue.shift();
    if (next instanceof Error) throw next;
    if (next instanceof Response) return next;
    return jsonResponse(next);
  };
}

function createFailOnCursorFetch(calls, failedCursor) {
  return async (input) => {
    const url = new URL(urlOf(input));
    calls.push(url.href);
    if (url.searchParams.get('cursor') === failedCursor) {
      return new Response('upstream failure', { status: 503 });
    }
    return jsonResponse({
      servers: [serverEntry('com.example/alpha')],
      metadata: { count: 1, nextCursor: failedCursor },
    });
  };
}

async function tempDir(t) {
  const dir = await mkdtemp(path.join(tmpdir(), 'asg-collect-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

function fixedParams(url) {
  return [...url.searchParams.entries()]
    .filter(([key]) => key !== 'cursor')
    .sort(([left], [right]) => left.localeCompare(right));
}

test('parseCommunity 提取所有分类的 GitHub owner/repo 并去重', () => {
  const repos = parseCommunity(COMMUNITY_MARKDOWN);
  assert.equal(Array.isArray(repos), true);
  assert.deepEqual([...repos].sort(), [
    'brave/brave-search-mcp',
    'crystaldba/postgres-mcp',
    'exa-labs/exa-mcp-server',
    'microsoft/playwright-mcp',
  ]);
  for (const repo of repos) {
    assert.match(repo, /^[\w.-]+\/[\w.-]+$/);
  }
});

test('parseCommunity 在没有任何 GitHub 仓库时返回空数组', () => {
  const markdown = '## Search\n- [External](https://example.com/owner/repo)\n';
  assert.deepEqual(parseCommunity(markdown), []);
});

test('syncRegistry 首轮全量使用 latest 并固定过滤条件翻页', async (t) => {
  const dir = await tempDir(t);
  const calls = [];
  const firstPage = {
    servers: [serverEntry('com.example/alpha'), serverEntry('com.example/beta')],
    metadata: { count: 2, nextCursor: 'cursor-page-2' },
  };
  const secondPage = {
    servers: [serverEntry('com.example/gamma')],
    metadata: { count: 1, nextCursor: null },
  };
  const fetchImpl = createFetch([firstPage, secondPage], calls);

  await syncRegistry({
    dir,
    fetchImpl,
    now: new Date('2026-01-01T00:00:00.000Z'),
  });

  assert.equal(calls.length, 2);
  const urls = calls.map((raw) => new URL(raw));
  for (const url of urls) {
    assert.equal(url.origin, REGISTRY_ORIGIN);
    assert.equal(url.pathname, '/v0.1/servers');
    assert.equal(url.searchParams.get('version'), 'latest');
    assert.equal(url.searchParams.get('updated_since'), null);
  }
  assert.equal(urls[0].searchParams.get('cursor'), null);
  assert.equal(urls[1].searchParams.get('cursor'), 'cursor-page-2');
  assert.deepEqual(fixedParams(urls[0]), fixedParams(urls[1]));
});

test('syncRegistry 二轮增量携带 updated_since 且翻页期间保持不变', async (t) => {
  const dir = await tempDir(t);
  const initialCalls = [];
  await syncRegistry({
    dir,
    fetchImpl: createFetch(
      [{ servers: [serverEntry('com.example/alpha')], metadata: { count: 1, nextCursor: null } }],
      initialCalls,
    ),
    now: new Date('2026-01-01T00:00:00.000Z'),
  });

  const incrementalCalls = [];
  const fetchImpl = createFetch(
    [
      {
        servers: [serverEntry('com.example/alpha')],
        metadata: { count: 1, nextCursor: 'delta-cursor' },
      },
      {
        servers: [serverEntry('com.example/beta')],
        metadata: { count: 1, nextCursor: null },
      },
    ],
    incrementalCalls,
  );
  await syncRegistry({
    dir,
    fetchImpl,
    now: new Date('2026-02-01T00:00:00.000Z'),
  });

  assert.equal(incrementalCalls.length, 2);
  const urls = incrementalCalls.map((raw) => new URL(raw));
  for (const url of urls) {
    assert.equal(url.origin, REGISTRY_ORIGIN);
    assert.equal(url.pathname, '/v0.1/servers');
  }
  const firstSince = urls[0].searchParams.get('updated_since');
  const secondSince = urls[1].searchParams.get('updated_since');
  assert.equal(typeof firstSince, 'string');
  assert.match(firstSince, RFC3339);
  assert.equal(secondSince, firstSince);

  const checkpoint = Date.parse('2026-01-01T00:00:00.000Z');
  const sinceTime = Date.parse(firstSince);
  assert.ok(sinceTime <= checkpoint);
  assert.ok(sinceTime >= checkpoint - 24 * 60 * 60 * 1000);

  assert.equal(urls[0].searchParams.get('cursor'), null);
  assert.equal(urls[1].searchParams.get('cursor'), 'delta-cursor');
  assert.deepEqual(fixedParams(urls[0]), fixedParams(urls[1]));
});

test('syncRegistry 增量同步失败不推进检查点', async (t) => {
  const dir = await tempDir(t);
  await syncRegistry({
    dir,
    fetchImpl: createFetch(
      [{ servers: [serverEntry('com.example/alpha')], metadata: { count: 1, nextCursor: null } }],
      [],
    ),
    now: new Date('2026-01-01T00:00:00.000Z'),
  });

  const failedCalls = [];
  await syncRegistry({
    dir,
    fetchImpl: createFailOnCursorFetch(failedCalls, 'fail-cursor'),
    now: new Date('2026-02-01T00:00:00.000Z'),
  }).catch(() => {});

  assert.ok(failedCalls.length >= 2);
  const failedUrls = failedCalls.map((raw) => new URL(raw));
  const failedSince = failedUrls[0].searchParams.get('updated_since');
  assert.equal(typeof failedSince, 'string');
  assert.equal(failedUrls[1].searchParams.get('cursor'), 'fail-cursor');

  const retryCalls = [];
  await syncRegistry({
    dir,
    fetchImpl: createFetch(
      [{ servers: [serverEntry('com.example/beta')], metadata: { count: 1, nextCursor: null } }],
      retryCalls,
    ),
    now: new Date('2026-03-01T00:00:00.000Z'),
  });

  assert.equal(retryCalls.length, 1);
  const retryUrl = new URL(retryCalls[0]);
  assert.equal(retryUrl.searchParams.get('updated_since'), failedSince);
  assert.equal(retryUrl.searchParams.get('cursor'), 'fail-cursor');
  assert.deepEqual(fixedParams(retryUrl), fixedParams(failedUrls[1]));
});
