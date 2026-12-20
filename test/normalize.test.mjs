import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizePlatform } from '../factory/normalize.mjs';

test('normalizePlatform 将 Telegram MCP 的各种写法归一为同一平台 ID', () => {
  const variants = [
    'Telegram',
    'telegram',
    'TELEGRAM',
    'Telegram MCP',
    'telegram mcp',
    'Ｔｅｌｅｇｒａｍ ＭＣＰ',
    '电报',
  ];
  const ids = variants.map((name) => normalizePlatform(name));

  for (const id of ids) {
    assert.equal(typeof id, 'string');
    assert.ok(id.trim().length > 0);
    assert.equal(id, id.toLowerCase());
    assert.equal(/\s/.test(id), false);
  }
  assert.equal(new Set(ids).size, 1);
});

test('normalizePlatform 对不同平台返回不同且稳定的 ID', () => {
  const telegram = normalizePlatform('Telegram');
  const github = normalizePlatform('GitHub');
  const slack = normalizePlatform('Slack');

  assert.notEqual(telegram, github);
  assert.notEqual(github, slack);
  assert.equal(normalizePlatform('github'), github);
  assert.equal(normalizePlatform('ＧｉｔＨｕｂ'), github);
});
