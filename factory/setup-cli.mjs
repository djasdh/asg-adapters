// 独立安装工厂 CLI，不调用或更新 PATH 中的个人 OpenCode。
import { execFileSync } from 'node:child_process';
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = join(import.meta.dirname, '../.runs/.cli');
const temp = mkdtempSync(join(tmpdir(), 'asg-cli-'));
try {
  const run = args => execFileSync(process.execPath, args, { stdio: 'inherit', cwd: temp });
  run([process.env.npm_execpath, 'install', '--prefix', temp, '--ignore-scripts', '--no-audit', '--no-fund', '@opencode/cli@2.6.6']);
  const pkg = join(temp, 'node_modules/@opencode/cli');
  run([join(pkg, 'postinstall.mjs')]);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, 'opencode');
  copyFileSync(join(pkg, 'bin/opencode.exe'), file);
  chmodSync(file, 0o755);
} finally {
  rmSync(temp, { recursive: true, force: true });
}
