import test from 'node:test';
import assert from 'node:assert/strict';
import { select } from '../factory/select.mjs';

function makeCandidate(id, overrides = {}) {
  return {
    id,
    name: `Search ${id}`,
    description: 'Search engine MCP server for web queries',
    repo: `acme/${id}`,
    url: `https://github.com/acme/${id}`,
    version: '1.0.0',
    updatedAt: '2025-12-01T00:00:00.000Z',
    stars: 500,
    topics: ['search', 'mcp'],
    status: 'active',
    ...overrides,
  };
}

function makeClassification(id, overrides = {}) {
  return {
    id,
    platforms: ['telegram'],
    objects: ['search'],
    domain: 'web',
    relevance: 'yes',
    ...overrides,
  };
}

function makeSeed(id, overrides = {}) {
  return {
    id,
    adapterId: `seed-${id}`,
    repo: `acme/${id}`,
    url: `https://github.com/acme/${id}`,
    revision: 'v1',
    name: `Seed ${id}`,
    domain: 'web',
    platforms: ['telegram'],
    objects: ['search'],
    ...overrides,
  };
}

test('select 保留候选与分类信息并生成任务字段', () => {
  const candidate = makeCandidate('alpha', {
    version: '2.3.4',
    server: { name: 'com.acme/alpha' },
  });
  const classification = makeClassification('alpha', {
    platforms: ['Telegram'],
    objects: ['search', 'web'],
    domain: 'web',
  });

  const rows = select([candidate], { classifications: [classification] });

  assert.equal(rows.length, 1);
  const [row] = rows;
  assert.equal(row.id, 'alpha');
  assert.equal(typeof row.adapterId, 'string');
  assert.ok(row.adapterId.length > 0);
  assert.equal(row.repo, 'acme/alpha');
  assert.equal(row.url, candidate.url);
  assert.equal(row.name, candidate.name);
  assert.equal(row.domain, 'web');
  assert.equal(Array.isArray(row.platforms), true);
  assert.equal(Array.isArray(row.objects), true);
  assert.ok(row.platforms.some((platform) => platform.toLowerCase() === 'telegram'));
  assert.ok(row.objects.includes('search'));
});

test('select 在缺省选项和分类时仍返回合法任务', () => {
  const rows = select([makeCandidate('solo')]);

  assert.equal(rows.length, 1);
  const [row] = rows;
  assert.equal(row.id, 'solo');
  assert.equal(typeof row.adapterId, 'string');
  assert.ok(row.adapterId.length > 0);
  assert.equal(typeof row.domain, 'string');
  assert.ok(row.domain.length > 0);
  assert.equal(Array.isArray(row.platforms), true);
  assert.equal(Array.isArray(row.objects), true);
});

test('select 固定种子排在候选之前且优先占用 limit', () => {
  const seeds = [makeSeed('seed-one'), makeSeed('seed-two')];
  const candidates = [makeCandidate('candidate-one'), makeCandidate('candidate-two')];

  const rows = select(candidates, { seeds, limit: 2 });
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map((row) => row.id), ['seed-one', 'seed-two']);

  const mixed = select(candidates, {
    seeds: [seeds[0]],
    limit: 2,
    classifications: candidates.map((candidate) => makeClassification(candidate.id)),
  });
  assert.equal(mixed.length, 2);
  assert.equal(mixed[0].id, 'seed-one');
  assert.match(mixed[1].id, /^candidate-/);
});

test('select 对同一仓库与同一 URL 身份去重', () => {
  const repoA = makeCandidate('repo-a', {
    repo: 'acme/shared',
    url: 'https://github.com/acme/shared',
  });
  const repoB = makeCandidate('repo-b', {
    repo: 'acme/shared',
    url: 'https://github.com/acme/shared',
  });
  const urlA = makeCandidate('url-a', {
    repo: undefined,
    url: 'https://github.com/acme/url-only',
  });
  const urlB = makeCandidate('url-b', {
    repo: undefined,
    url: 'https://github.com/acme/url-only',
  });
  const unique = makeCandidate('unique-one');
  const candidates = [repoA, repoB, urlA, urlB, unique];
  const classifications = candidates.map((candidate) => makeClassification(candidate.id));

  const rows = select(candidates, { classifications, limit: 10 });

  assert.equal(rows.length, 3);
  assert.equal(rows.filter((row) => row.repo === 'acme/shared').length, 1);
  assert.equal(rows.filter((row) => row.url === 'https://github.com/acme/url-only').length, 1);
  assert.equal(rows.filter((row) => row.id === 'unique-one').length, 1);
});

test('固定种子的版本化运行包不丢失，重复种子不占名额',()=>{
  const seed=makeSeed('one',{package:'example@1.0.0'});
  const [first,...others]=select([],{seeds:[seed,seed]});
  assert.equal(first.package,'example@1.0.0');
  assert.equal(others.length,0);
});

test('相等条件下，同一发布方的多个实现排在新发布方之后',()=>{
  const candidates=['a','b','z'].map(id=>makeCandidate(id,{repo:id==='z'?'different/z':`acme/${id}`}));
  const picked=select(candidates,{limit:2});
  assert.ok(picked.some(t=>t.repo==='different/z'));
});

test('select 合并同一身份的跨平台分类', () => {
  const base = {
    repo: 'acme/cross-platform',
    url: 'https://github.com/acme/cross-platform',
  };
  const telegramCandidate = makeCandidate('cross-telegram', base);
  const discordCandidate = makeCandidate('cross-discord', base);
  const classifications = [
    makeClassification('cross-telegram', { platforms: ['Telegram'] }),
    makeClassification('cross-discord', { platforms: ['Discord'] }),
  ];

  const rows = select([telegramCandidate, discordCandidate], { classifications });

  assert.equal(rows.length, 1);
  const platforms = rows[0].platforms.map((platform) => platform.toLowerCase());
  assert.ok(platforms.includes('telegram'));
  assert.ok(platforms.includes('discord'));
});

test('select 保留零星日历读取来源，星数及搜索字样不作为准入门槛', () => {
  const lowNonSearch = makeCandidate('low-non-search', {
    repo: 'acme/calendar',
    url: 'https://github.com/acme/calendar',
    name: 'Calendar Planner',
    description: 'Manage team calendar events and reminders',
    topics: ['calendar', 'productivity'],
    stars: 0,
  });
  const highNonSearch = makeCandidate('high-non-search', {
    repo: 'acme/database',
    url: 'https://github.com/acme/database',
    name: 'Database Studio',
    description: 'Manage SQL databases and migrations',
    topics: ['database', 'sql'],
    stars: 50000,
  });
  const lowSearch = makeCandidate('low-search', {
    repo: 'acme/tiny-search',
    url: 'https://github.com/acme/tiny-search',
    name: 'Tiny Search',
    description: 'Search documentation quickly',
    topics: ['search'],
    stars: 0,
  });
  const classifications = [
    makeClassification('low-non-search', {
      platforms: ['telegram'],
      objects: ['calendar'],
      domain: 'productivity',
    }),
    makeClassification('high-non-search', {
      platforms: ['telegram'],
      objects: ['database'],
      domain: 'database',
    }),
    makeClassification('low-search', {
      platforms: ['telegram'],
      objects: ['search'],
      domain: 'search',
    }),
  ];

  const ids = select(
    [lowNonSearch, highNonSearch, lowSearch],
    { classifications, limit: 10 },
  ).map((row) => row.id);

  assert.ok(ids.includes('low-non-search'));
  assert.ok(ids.includes('high-non-search'));
  assert.ok(ids.includes('low-search'));
});

test('select 不返回已撤回的候选', () => {
  const active = makeCandidate('active-one');
  const deleted = makeCandidate('deleted-one', { status: 'deleted' });

  const rows = select([active, deleted], {
    classifications: [
      makeClassification('active-one'),
      makeClassification('deleted-one'),
    ],
  });

  assert.deepEqual(rows.map((row) => row.id), ['active-one']);
});

test('select 不返回分类为不相关 no 的候选', () => {
  const keep = makeCandidate('keep-one');
  const drop = makeCandidate('drop-one');

  const rows = select([keep, drop], {
    classifications: [
      makeClassification('keep-one'),
      makeClassification('drop-one', { relevance: 'no' }),
    ],
  });

  assert.deepEqual(rows.map((row) => row.id), ['keep-one']);
});

test('select 默认最多返回 1000 个唯一任务', () => {
  const candidates = [];
  const classifications = [];
  const platforms = ['telegram', 'discord', 'slack', 'notion', 'github'];
  const objects = ['search', 'docs', 'files', 'messages', 'database'];
  const domains = ['search', 'productivity', 'developer', 'communication', 'data'];

  for (let index = 0; index < 1200; index += 1) {
    const id = `bulk-${index}`;
    candidates.push(makeCandidate(id, {
      repo: `acme/${id}`,
      url: `https://github.com/acme/${id}`,
      stars: 5000,
    }));
    classifications.push(makeClassification(id, {
      platforms: [platforms[index % platforms.length]],
      objects: [objects[index % objects.length]],
      domain: domains[index % domains.length],
    }));
  }

  const rows = select(candidates, { classifications });

  assert.equal(rows.length, 1000);
  assert.equal(new Set(rows.map((row) => row.id)).size, 1000);
});

test('select 配额不足时剩余名额回流以填满 limit', () => {
  const candidates = [];
  const classifications = [];

  for (let index = 0; index < 8; index += 1) {
    const id = `same-bucket-${index}`;
    candidates.push(makeCandidate(id, {
      repo: `acme/${id}`,
      url: `https://github.com/acme/${id}`,
    }));
    classifications.push(makeClassification(id, {
      platforms: ['telegram'],
      objects: ['search'],
      domain: 'search',
    }));
  }

  const rows = select(candidates, { classifications, limit: 5 });

  assert.equal(rows.length, 5);
  assert.equal(new Set(rows.map((row) => row.id)).size, 5);
});

test('select 相同输入重复调用结果稳定且不修改输入', () => {
  const candidates = [
    makeCandidate('stable-a'),
    makeCandidate('stable-b', { stars: 2000 }),
    makeCandidate('stable-c', { stars: 100 }),
    makeCandidate('stable-d', { stars: 800 }),
  ];
  const options = {
    seeds: [makeSeed('stable-seed')],
    limit: 5,
    classifications: candidates.map((candidate, index) => makeClassification(candidate.id, {
      platforms: [index % 2 === 0 ? 'telegram' : 'discord'],
    })),
  };
  const originalCandidates = structuredClone(candidates);
  const originalOptions = structuredClone(options);

  const first = select(candidates, options);
  const second = select(structuredClone(candidates), structuredClone(options));

  assert.deepEqual(first, second);
  assert.deepEqual(candidates, originalCandidates);
  assert.deepEqual(options, originalOptions);
  assert.equal(first[0].id, 'stable-seed');
});
