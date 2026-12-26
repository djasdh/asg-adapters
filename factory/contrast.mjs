import { isDeepStrictEqual as equal } from 'node:util';

// 只对已有观测做对照，不推测哪些字段在业务上重要，也不重新调用上游。
export function contrast({ runs, markers, session, tool }) {
  if (!Array.isArray(runs) || !runs.length || !Array.isArray(markers)) throw Error('缺少观测记录');
  const parameters = new Set(runs.flatMap(r => Object.keys(r.args)));
  const isolated = new Set(), changed = new Set();
  const pairs = [];
  for (let i = 0; i < runs.length; i++) {
    for (let j = i + 1; j < runs.length; j++) {
      const keys = [...parameters].filter(k => !equal(runs[i].args[k], runs[j].args[k]));
      for (const k of keys) changed.add(k);
      if (keys.length !== 1) continue;
      isolated.add(keys[0]);
      pairs.push({ cases: [i, j], parameter: keys[0], sameOutput: equal(runs[i].value, runs[j].value) });
    }
  }
  return { tool, transport: session.transport, server: session.server.name, keys: session.keys,
    asserted: markers.map(m => m.from), pairs,
    coupled: [...changed].filter(k => !isolated.has(k)),
    fixed: [...parameters].filter(k => !changed.has(k)),
    identical: runs.length > 1 && runs.every(r => equal(r.value, runs[0].value)) };
}

// 同名配置的取值不由这个检查证明；旧观测缺少配置记录时不推断匹配。
export function bindingDiff(session, transport) {
  if (session?.transport !== transport?.type) return { observed: session?.transport, declared: transport?.type };
  if (!Array.isArray(session.keys)) return;
  const http = transport.type === 'http';
  const normalize = key => http ? key.toLowerCase() : key;
  const declared = new Set(Object.keys((http ? transport.headers : transport.env) ?? {}).map(normalize));
  const runtime = new Set(transport.runtime === 'upstream'
    ? ['ASG_RUNTIME_ROOT','ASG_RUNTIME_DATA','ASG_RUNTIME_NODE','ASG_RUNTIME_PYTHON','ASG_ADAPTER_ID'] : []);
  const extra = session.keys.filter(k => !runtime.has(k) && !declared.has(normalize(k)));
  if (extra.length) return { extra };
}
