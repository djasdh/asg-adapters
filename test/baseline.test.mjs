import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { selection } from '../factory/pipeline.mjs';
import { select } from '../factory/select.mjs';

const lines = text => text.trim().split('\n').map(row => JSON.parse(row));
const baseline = lines(readFileSync(new URL('../batches/001/results.jsonl', import.meta.url), 'utf8'));
test('首轮失败者才重试，进度、收录与业务实测分开统计', () => {
  assert.equal(new Set(baseline.map(x => x.adapterId)).size, 1000);
  for (const row of baseline) {
    assert.equal(row.retry !== null, row.first === 'failed');
    assert.equal(row.verification !== null, (row.retry ?? row.first) === 'generated');
    if (row.catalog) assert.ok(row.verification);
  }
  assert.deepEqual(['first','retry','verification','catalog'].map(k => baseline.filter(x =>
    k === 'first' || k === 'retry' ? x[k] === 'generated' : x[k] !== null).length), [565,304,869,689]);
});

test('第二批恰好 100 个唯一仓库和固定提交，与第一批不交叉', async () => {
  const rows = await selection();
  assert.equal(rows.length, 100);
  assert.deepEqual(select(rows, baseline, 100), rows);
  const old = new Set(baseline.map(x => x.adapterId));
  const repos = new Set(baseline.map(x => x.repo?.toLowerCase()));
  for (const row of rows) {
    assert.match(row.adapterId, /^[a-z0-9][a-z0-9._-]{1,62}[a-z0-9]$/);
    assert.match(row.revision, /^[a-f0-9]{40}$/);
    assert.match(row.repo, /^[\w.-]+\/[\w.-]+$/);
    assert.ok(!old.has(row.adapterId), row.adapterId);
    assert.ok(!repos.has(row.repo.toLowerCase()), row.repo);
  }
});
