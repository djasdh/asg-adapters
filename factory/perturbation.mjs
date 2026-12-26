import { isDeepStrictEqual as equal } from 'node:util';

// 路径内部保留原始键，避免把对象中的点、方括号或名为 $json 的键解释成指令。
const decode = Symbol('$json');
const fromParts = from => from.split('.').map(k => k === '$json' ? decode : k);
const object = v => v !== null && typeof v === 'object';
const show = parts => parts.map((k, i) => {
  if (k !== decode && (!k || k === '$json' || /[.\[\]]/.test(k))) return `[${JSON.stringify(k)}]`;
  return (i ? '.' : '') + (k === decode ? '$json' : k);
}).join('');
export const at = (value, parts) => parts.reduce((v, k) => {
  if (k === decode) return JSON.parse(v);
  return v != null && Object.hasOwn(v, k) ? v[k] : undefined;
}, value);
export const sourceValue = (value, from) => at(value, fromParts(from));

export function outputParts(path) {
  if (typeof path !== 'string' || !path.trim() || !/^[^.\[\]]+(?:\[\d+\]|\.[^.\[\]]+)*$/.test(path)) {
    throw Object.assign(Error(`无效路径 ${path}`), {code:'EXPERIMENT_INVALID'});
  }
  return path.replace(/\[(\d+)\]/g, '.$1').split('.');
}

// 只编辑单次回放的副本。每个 $json 都在原有层级重新编码，其他响应通道保持原样。
function replace(value, parts, injected, i = 0) {
  if (i === parts.length) return injected;
  const k = parts[i];
  if (k === decode) return JSON.stringify(replace(JSON.parse(value), parts, injected, i + 1));
  value[k] = replace(value[k], parts, injected, i + 1);
  return value;
}

function* leaves(value, parts = [], findEncoded = false) {
  if (object(value)) {
    for (const [key, child] of Object.entries(value)) yield* leaves(child, [...parts, key], findEncoded);
    return;
  }
  yield { parts, value };
  // 只在排查同值来源时展开编码的副本，不把正常业务字符串擅自当成结构化字段。
  if (findEncoded && typeof value === 'string' && /^\s*(?:\[|\{|"|true$|false$|null$|-?\d)/.test(value)) {
    let parsed;
    try { parsed = JSON.parse(value); } catch { return; }
    yield* leaves(parsed, [...parts, decode], true);
  }
}

function changedValue(value) {
  if (typeof value === 'string') return `${value}-asg-37`;
  if (typeof value === 'boolean') return !value;
  if (typeof value === 'number') {
    if (Number.isSafeInteger(value)) return value <= Number.MAX_SAFE_INTEGER - 37 ? value + 37 : value - 37;
    return value + 37 !== value ? value + 37 : -value;
  }
  if (value === null) return 'asg-37';
  throw new Error('需要 JSON 叶子值');
}

// 对整个对象的基线断言也定位到具体差异，缺失与显式 null 分开表示。
export function* differences(expected, actual, path, from) {
  if (equal(expected, actual)) return;
  if (object(expected) && object(actual) && Array.isArray(expected) === Array.isArray(actual)) {
    let found = false;
    for (const key of new Set([...Object.keys(expected), ...Object.keys(actual)])) {
      const left = at(expected, [key]), right = at(actual, [key]);
      if (equal(left, right)) continue;
      found = true;
      yield* differences(left, right, [...path, key], from && [...from, key]);
    }
    if (found) return;
  }
  yield { output: show(path), expected: display(expected), actual: display(actual), ...(from ? {declaredSource:show(from)} : {}) };
}

export const display = v => v === undefined ? { missing: true } : v;

export function markerDifferences(marker, actual, from) {
  return differences(marker.equals, actual, outputParts(marker.path), from && fromParts(from));
}

// 逐一扰动同值候选，同一次对照可以检查所有同值输出。重复值再多，每个候选只需额外回放一次。
async function locate(result, failures, test, stats) {
  const byValue = new Map();
  for (const f of failures) {
    if (!equal(f.actual, f.original)) continue;
    if (!byValue.has(f.original)) byValue.set(f.original, []);
    byValue.get(f.original).push(f);
  }
  if (!byValue.size) return;
  for (const { parts, value:original } of leaves(result, [], true)) {
    const group = byValue.get(original);
    if (!group) continue;
    const candidates = group.filter(f => !equal(f.declared, parts));
    if (!candidates.length) continue;
    const { value, issues } = await test(parts, candidates[0].injected);
    stats.sourceProbes++;
    for (const f of candidates) {
      f.candidateCount++;
      if (!issues.length && equal(at(value, f.target), f.injected)) f.matches.push(parts);
    }
  }
}

function mismatch({ declared, target, original, injected, actual, matches, candidateCount, relative }, issue) {
  const output = show(target), declaredSource = show(declared);
  const details = { declaredSource, output, original, injected, expected:injected, actual:display(actual), candidateCount };
  if (matches.length !== 1) {
    const ambiguous = matches.length > 1;
    issue('MARKER_MISMATCH', ambiguous ? '多个来源都能影响该字段' : '扰动后输出与预期不符', output,
      { ...details, matchingSources:matches.map(show), suggestion:ambiguous ? '检查多来源组合逻辑' : '检查字段是否被固定、转换或读取自其他来源' });
    return;
  }
  const [source] = matches;
  // 整对象直映时，同时指出能直接替换的 from 前缀，避免逐个修改成百上千条叶子断言。
  if (relative.length && source.length > relative.length && equal(source.slice(-relative.length), relative)) {
    details.markerFrom = show(declared.slice(0, -relative.length));
    details.candidateFrom = show(source.slice(0, -relative.length));
  }
  issue('PERTURBATION_SOURCE_MISMATCH', '单独扰动另一来源时输出才匹配', output,
    { ...details, detectedSource:show(source), suggestion:'按实际读取路径修正 observe 的 from 并重新采集，或修正适配器读取路径' });
}

// 直映断言的扰动与来源诊断分开计数。诊断不会改写观测、替换声明或消除原反例。
export async function checkMappings(exp, { run, issue, stats, strict }) {
  const result = exp.mocks[0]?.result;
  const failures = [];
  const test = (parts, injected) => run(exp, { calls:exp.expect.calls }, mocks => {
    mocks[0].result = replace(mocks[0].result, parts, injected);
  });
  for (const marker of exp.observed?.markers ?? []) {
    const { from, to, perturb = true } = marker;
    if (!perturb) { stats.skippedMarkers++; continue; }
    const source = fromParts(from);
    let target, root;
    try { target = outputParts(to); root = at(result, source); }
    catch (e) {
      issue('EXPERIMENT_INVALID', `无法解析直映字段：${e.message}`, to, {declaredSource:from});
      continue;
    }
    if (root === undefined) {
      issue('EXPERIMENT_INVALID', `观测来源不存在：${from}`, to, { declaredSource:from });
      continue;
    }
    if (!strict && (source.at(-1) === decode || !(typeof root === 'string' && root.trim() || Number.isSafeInteger(root)))) {
      stats.skippedMarkers++;
      continue;
    }
    const before = stats.perturbations;
    for (const { parts, value:original } of leaves(root)) {
      const declared = [...source, ...parts], output = [...target, ...parts];
      const injected = changedValue(original);
      const { value, issues } = await test(declared, injected);
      stats.perturbations++;
      const actual = at(value, output);
      for (const { code, message, path, ...details } of issues) {
        issue(code, message, path ?? show(output), { declaredSource:show(declared), output:show(output),
          original, injected, expected:injected, actual:display(actual), ...details });
      }
      if (!issues.length && !equal(actual, injected)) {
        failures.push({declared,target:output,relative:parts,original,injected,actual,matches:[],candidateCount:0});
      }
    }
    if (stats.perturbations === before) stats.skippedMarkers++;
  }
  await locate(result, failures, test, stats);
  for (const failure of failures) mismatch(failure, issue);
}
