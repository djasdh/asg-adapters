import { existsSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pack, readRuntime } from './pack.mjs';
import { bindTransport, launch } from './install.mjs';
import { probe } from './probe.mjs';
import { diagnostics, assertReady } from './diagnostics.mjs';
import { reusableBuild, rememberBuild } from './build-cache.mjs';

export function toolSummary(tool) {
  return { name: tool.name, args: Object.keys(tool.inputSchema?.properties ?? {}), required: tool.inputSchema?.required };
}

export async function buildRuntime(cwd, dependency, order) {
  const d = diagnostics();
  const nodes = new Map(dependency.nodes.map((n,i) => [n.id, { n, i }]));
  const failed = new Set();
  await rm(join(cwd, 'runtime'), { recursive: true, force: true });
  for (const id of order) {
    const { n, i } = nodes.get(id);
    const missing = n.dependsOn.filter(key => failed.has(key));
    if (missing.length) {
      d.block(id, missing);
      failed.add(id);
      continue;
    }
    for (const [j, step] of (n.steps ?? []).entries()) {
      try { await pack(step, cwd); }
      catch (e) {
        d.add('BUILD_FAILED', 'dependency.dag.json', `nodes[${i}].steps[${j}]`, `构建节点 ${id}（${step.op}）：${e.message}`);
        failed.add(id);
        break;
      }
    }
  }
  assertReady(d.result());
  await validateOutput(cwd);
}

async function validateOutput(cwd) {
  try { return await readRuntime(cwd); }
  catch (error) {
    const d = diagnostics();
    d.add('RUNTIME_INVALID', 'runtime/runtime.json', '', error.message);
    assertReady(d.result());
  }
}

export async function ensureRuntime(ctx, { rebuild, cacheFile } = {}) {
  const { cwd, plan, task, dependency } = ctx;
  if (plan.fullyRemote) return false;
  if (!rebuild && existsSync(join(cwd, 'runtime/runtime.json'))) {
    await validateOutput(cwd);
    return false;
  }
  if (cacheFile && await reusableBuild(cwd, dependency, task, cacheFile)) return true;
  await buildRuntime(cwd, dependency, plan.dependencyOrder);
  if (cacheFile) await rememberBuild(cwd, dependency, task, cacheFile);
  return false;
}

// 构建后的目录与安装后的目录都按实际启动参数去重。只枚举本地 MCP，不调用业务工具。
export async function inspectRuntime(sources, root, d, missing = [], timeout_ms) {
  const cache = new Map(), inspections = [], tools = [];
  for (const [source, { transport, tool }] of Object.entries(sources)) {
    if (transport.type !== 'stdio') continue;
    const env = Object.values(transport.env ?? {});
    if (env.some(v => typeof v === 'string' && v.startsWith('env:') && missing.includes(v.slice(4)))) {
      inspections.push({ source, status: 'unknown', reason: '缺少凭据' });
      d.unknown.push(source);
      continue;
    }
    const key = JSON.stringify(transport);
    if (!cache.has(key)) {
      const observed = await probe({ op: 'inspect', transport, timeout_ms }, root);
      const list = observed.value?.tools;
      if (Array.isArray(list)) {
        cache.set(key, new Set(list.map(t => t.name)));
        tools.push(...list.map(toolSummary));
      } else if (observed.error?.code === 'ENV_MISSING') cache.set(key, 'unknown');
      else {
        d.add('RUNTIME_START_FAILED', 'runtime/runtime.json', 'entry', `无法读取运行包工具目录：${observed.error?.message ?? '无 tools'}`);
        cache.set(key, null);
      }
    }
    const names = cache.get(key);
    if (names === 'unknown') {
      inspections.push({ source, status:'unknown', reason:'缺少凭据' });
      d.unknown.push(source);
    } else if (names && tool && !names.has(tool)) {
      d.add('TOOL_MISSING', 'adapter/gateway.yaml', `search.sources.${source}.tool`, `运行包没有 ${source} 绑定的 ${tool}`);
      inspections.push({ source, status:'failed' });
    } else inspections.push({ source, status:names ? 'passed' : 'failed' });
  }
  return { tools, inspections };
}

export async function buildAndInspect(ctx, options = {}) {
  const { cwd, task, plan, sources, report } = ctx;
  if (report.status !== 'passed' || plan.fullyRemote) return { ...plan, ...report, tools:[], inspections:[] };
  const d = diagnostics();
  const reusedBuild = options.existing ? false : await ensureRuntime(ctx, { rebuild:true, cacheFile:options.cacheFile });
  if (options.existing) await validateOutput(cwd);
  const root = resolve(cwd, '.probe');
  const start = launch(resolve(cwd, 'runtime'), root, task.adapterId, process.env.ASG_PYTHON || 'python3');
  const local = Object.entries(sources ?? {}).filter(([,s]) => s.transport.type === 'stdio');
  const bound = local.length ? Object.fromEntries(local.map(([key,s]) => [key,
    { tool:s.tool, transport:bindTransport(s.transport, start) }])) : { upstream:{ transport:start } };
  const result = await inspectRuntime(bound, root, d, [], options.timeout_ms);
  const checked = d.result();
  if (checked.status === 'passed' && checked.unknown.length) checked.status = 'unknown';
  return { ...plan, ...checked, ...result, reusedBuild };
}
