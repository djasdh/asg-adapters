// 在可独立回收的进程中执行准备或验收，只把验收反例交给模型。
import { readFileSync } from 'node:fs';
import { check, prepare } from './pipeline.mjs';
import { infrastructureFailure } from './runner.mjs';

const { task, smoke, gateway, cacheFile } = JSON.parse(readFileSync(0, 'utf8'));
const cwd = process.cwd();
try {
  if (task) await prepare(task, cwd);
  else {
    const report = await check(cwd, { gateway, smoke, cacheFile, rebuild: true, strict: true });
    console.log('ASG_STAGE ' + JSON.stringify({ replay: report.replay.status, fullyRemote: report.plan.fullyRemote, reusedBuild:report.reusedBuild }));
  }
} catch (e) {
  const infrastructure = infrastructureFailure(e, !!task);
  console.log('ASG_STAGE ' + JSON.stringify({ reason:e.message, diagnostics:e.diagnostics, retryable: !infrastructure }));
  process.exitCode = 1;
}
