import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';

test('发布流水线固定上传白名单且写权限任务不执行外部入口', () => {
  const workflow = parse(readFileSync('.github/workflows/batch.yml', 'utf8'));
  const verifyJob = workflow.jobs.verify;
  const verifySteps = verifyJob.steps;
  assert.equal(verifySteps.find((step) => step.uses?.startsWith('actions/setup-node')).with['node-version'], '26');
  const uploads = verifySteps.filter((step) => step.uses?.startsWith('actions/upload-artifact'));
  for (const step of uploads) {
    assert.notEqual(step.with.path.trim(), '.out', '上传必须是明确路径列表');
    assert.match(step.with.path, /validation\.json/);
  }
  const publishText = JSON.stringify(workflow.jobs.publish);
  assert.equal(publishText.includes('factory/check.mjs'), false);
  assert.equal(publishText.includes('factory/verify.mjs'), false);
});

test('测试工作流使用支持网络限制的 Node，且仓库禁止行尾转换', () => {
  const workflow = parse(readFileSync('.github/workflows/test.yml', 'utf8'));
  const setup = workflow.jobs.check.steps.find((step) => step.uses?.startsWith('actions/setup-node'));
  assert.equal(setup.with['node-version'], '26');
  assert.match(readFileSync('.gitattributes', 'utf8'), /^\* -text$/m);
});
