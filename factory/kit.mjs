// 生成时的精简命令入口。完整数据保留在工作区，避免整份返回塞入模型上下文。
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parse } from 'yaml';
import { probe } from './probe.mjs';
import { bindTransport, launch } from './install.mjs';
import { preflight } from './contract.mjs';
import { buildAndInspect, toolSummary } from './runtime.mjs';
import { save as checkpoint } from './runner.mjs';
import { matchesRef } from './quality.mjs';
import { contrast } from './contrast.mjs';
import { roundtrip } from './roundtrip.mjs';

export async function kit(request, cwd = process.cwd()) {
  cwd = resolve(cwd);
  if (request.op === 'lint') return (await preflight(cwd)).report;
  if (request.op === 'build' || request.op === 'runtime') {
    const ctx = await preflight(cwd, { build:true });
    try {
      return await buildAndInspect(ctx, { existing:request.op === 'runtime', timeout_ms: request.timeout_ms, cacheFile: process.env.ASG_BUILD_CACHE });
    } catch (e) {
      if (e.diagnostics) return e.diagnostics;
      throw e;
    }
  }
  const read = async file => JSON.parse(await readFile(join(cwd, file), 'utf8'));
  const task = await read('task.json');
  if (request.op === 'contrast') {
    if (typeof request.node !== 'string' || !/^[\w-][\w.-]*$/.test(request.node)) throw Error('contrast 需要观测节点 ID');
    return contrast(await read(`observations/${request.node}.trace.json`));
  }
  const { save, ...input } = request;
  if (save && !/^[a-z0-9][a-z0-9_-]*$/i.test(save)) throw Error('save 应为不含扩展名的文件名');
  let local;
  function transport(t) {
    if (t && t.runtime !== 'upstream') return t;
    local ??= launch(join(cwd, 'runtime'), join(cwd, '.probe'), task.adapterId, process.env.ASG_PYTHON || 'python3');
    return bindTransport(t ?? { runtime:'upstream' }, local);
  }
  if (['resolve', 'search'].includes(input.op) && input.mocks === undefined) {
    const config = parse(await readFile(join(cwd, 'adapter/gateway.yaml'), 'utf8'));
    input.transports = Object.fromEntries(Object.entries(config.search.sources).map(([k, s]) => [k, transport(s.transport)]));
  } else if (['inspect','invoke','perturb','observe'].includes(input.op)) {
    if (input.op === 'observe' && input.node?.kind === 'object') {
      for (const c of input.cases ?? []) {
        if (!matchesRef(c.ref, task.adapterId, input.node.type)) throw Error(`期望 ${task.adapterId}@${input.node.type}=稳定身份?参数=值，实际 ${c.ref}`);
      }
    }
    input.transport = transport(input.transport);
  }
  const result = input.op === 'roundtrip'
    ? await roundtrip(input, cwd, task, await read('adapter/asg-extension.json'))
    : await probe(input, cwd);
  if (save) {
    await mkdir(join(cwd, 'observations', 'previews'), { recursive: true });
    await writeFile(join(cwd, 'observations', 'previews', `${save}.json`), JSON.stringify(result) + '\n');
  }
  if (result.error) throw Error(`${result.error.code}: ${result.error.message}`);
  if (input.op === 'inspect') return result.value.tools.map(toolSummary);
  if (input.op === 'perturb') return result.value.comparisons.map(c => ({ index:c.index, changes:c.paths.length, paths:c.paths.slice(0,12) }));
  if (input.op === 'observe') return { node:result.value.id, evidence:result.value.evidence,
    ...(result.value.observation.paths.length ? {} : { warning: '不同实参返回完全相同，检查错误正文、默认回退或无效参数' }) };
  return result;
}

if (import.meta.main) {
  const arg = process.argv[2];
  const requests = JSON.parse(arg?.startsWith('@') ? await readFile(arg.slice(1), 'utf8') : arg);
  for (const request of Array.isArray(requests) ? requests : [requests]) {
    const start = Date.now();
    let status = 'error', checks;
    try {
      const result = await kit(request);
      const checking = ['lint','build','runtime'].includes(request.op);
      if ((checking && ['failed','blocked'].includes(result.status)) || (request.op === 'roundtrip' && result.status === 'failed')) process.exitCode = 1;
      status = request.op === 'roundtrip' ? result.status : checking && result.status !== 'passed' ? result.status : 'completed';
      if (checking) {
        if (request.op === 'lint') {
          const codes = {};
          for (const {code} of result.issues) codes[code] = (codes[code] ?? 0) + 1;
          checks = {codes, ...result.replay};
        }
        checkpoint(`${request.op}.report.json`, result);
        console.log(JSON.stringify(result));
      } else if (request.op === 'roundtrip') {
        console.log(JSON.stringify(result));
      } else {
        const text = JSON.stringify(result);
        console.log(text.length > 2300 ? text.slice(0,2300) + '…（仅截断预览）' : text);
      }
    } catch (error) {
      console.error(`${request.op} ${request.node?.id ?? request.tool ?? ''}: ${error.message}`);
      process.exitCode = 1;
    } finally {
      // 只记工具顺序和目标，不写请求实参、命令、凭据或响应正文。
      const event = { start, ms: Date.now() - start, op: request.op, tool: request.tool,
        node: request.node?.id ?? (typeof request.node === 'string' ? request.node : undefined), status, checks };
      await appendFile('kit.jsonl', JSON.stringify(event) + '\n').catch(() => {});
    }
  }
}
