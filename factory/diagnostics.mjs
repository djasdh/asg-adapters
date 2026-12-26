// 诊断始终保留可定位的字段。缺前置输入时只记录阻塞，不推断依赖它的字段也错了。
export function diagnostics() {
  const issues = [], blocked = [], unknown = [];
  const add = (code, file, path, message, details) => issues.push({ code, file, path, message:String(message ?? code), ...details });
  const block = (check, missing) => blocked.push({ check, missing });
  const result = () => {
    // 在长诊断之前列出可一并修正的映射，仍逐条保留全部独立错误及原始差异。
    const mappings = new Map();
    for (const item of issues) {
      if (!item.detectedSource) continue;
      const from = item.markerFrom ?? item.declaredSource;
      const candidate = item.candidateFrom ?? item.detectedSource;
      const key = JSON.stringify([from,candidate]);
      if (!mappings.has(key)) mappings.set(key, {from, candidate, nodes:new Set(), count:0});
      const group = mappings.get(key);
      group.nodes.add(item.nodeId);
      group.count++;
    }
    const sourceHints = [...mappings.values()].map(g => ({...g,nodes:[...g.nodes]}));
    return { status:issues.length ? 'failed' : blocked.length ? 'blocked' : 'passed',
      ...(sourceHints.length ? {sourceHints} : {}), issues, blocked, unknown:[...new Set(unknown)] };
  };
  return { add, block, issues, blocked, unknown, result };
}

export function summary({ issues, blocked }) {
  const groups = new Map();
  for (const { file, path, code, message, phase, detectedSource } of issues) {
    const key = `${code} ${file}${phase ? ` [${phase}]` : ''}`;
    if (!groups.has(key)) groups.set(key, new Map());
    const group = groups.get(key);
    if (!group.has(message)) group.set(message, new Set());
    group.get(message).add(detectedSource ? `${path} ← ${detectedSource}` : path);
  }
  const lines = [];
  for (const [key, group] of groups) for (const [message, paths] of group) {
    lines.push(`${key}${[...paths].some(Boolean) ? '.' + [...paths].join('、') : ''}：${message}`);
  }
  for (const { check, missing } of blocked) lines.push(`${check} 等待 ${missing.join('、')}`);
  return lines.join('\n');
}

export function assertReady(report) {
  if (report.status === 'passed') return;
  throw Object.assign(Error(summary(report)), { code: report.issues[0]?.code ?? 'BLOCKED', diagnostics: report });
}
