import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const json = file => JSON.parse(readFileSync(file, 'utf8'));
const hash = data => createHash('sha256').update(data).digest('hex');
const usage = '用法：node bench/discovery.mjs <批次工作目录> [--overlay 新批次目录] [--gateway ASG根目录] [--cases 题库.json] [--local-e5]';

// 每个适配器只取当前交付，不递归扫描上游、暂存目录或历史副本。
function loadBatch(root) {
  const adapters = new Map();
  for (const dir of readdirSync(root, { withFileTypes: true })) {
    const id = dir.name;
    if (!dir.isDirectory() || id.startsWith('.') || /\.previous-\d+$/.test(id)) continue;
    const work = join(root, id);
    const reportFile = join(work, 'report.json');
    const manifestFile = join(work, 'delivery', 'asg-extension.json');
    const generation = join(work, 'generation.json');
    if (!existsSync(reportFile) && !existsSync(manifestFile) && !existsSync(generation)) continue;
    if (existsSync(generation) && json(generation).state !== 'generated') throw Error(`${id} 尚未生成成功`);
    const report = json(reportFile);
    const manifest = json(manifestFile);
    const capabilities = report.gateway?.capabilities;
    if (report.adapterId !== id || manifest.id !== id || !Array.isArray(capabilities) || !capabilities.length) {
      throw Error(`${id} 的目录、报告和清单 ID 不一致或没有能力`);
    }
    adapters.set(id, { manifest, capabilities });
  }
  if (!adapters.size) throw Error('批次没有可用报告，请指定包含各适配器工作区的目录');
  return adapters;
}

function capabilityKey({ tool, capability }) {
  return { object: capability.type, search: capability.category, fetch: capability.name }[tool];
}

function candidate(manifest, record, collectFields) {
  const { tool, sourceId, capability: cap } = record;
  const capKey = capabilityKey(record);
  if (!sourceId || typeof capKey !== 'string' || !capKey.trim()) throw Error(`${manifest.id} 的能力标识不完整`);
  const engine = manifest.search_engines?.find(e => e.id === sourceId);
  const object = tool === 'object' ? manifest.objects?.find(o => o.type === capKey) : undefined;
  if ((tool === 'object' && !object) || (tool === 'search' && !engine)) {
    throw Error(`${manifest.id} 的报告与交付清单不匹配：${sourceId}:${capKey}`);
  }
  // 报告决定有哪些能力，清单补回发现时可能被裁剪的描述、别名和示例。
  const fields = collectFields([
    sourceId, manifest.id, manifest.name, manifest.description, engine?.name, engine?.displayName,
    engine?.description, capKey, cap.description, cap.refSyntax, object?.description, object?.ref_syntax,
  ], [manifest.aliases, engine?.aliases, cap.aliases, cap.examples, object?.aliases, object?.examples]);
  const item = { ...record, adapterId: manifest.id, displayName: engine?.name ?? manifest.name, available: true };
  return { item, capKey, fields: [...new Set(fields)] };
}

// 题库标签使用适配器 ID，精确查询则使用 ASG 实际的 sourceId（两者可能不同）。
function label(item) {
  const key = `${item.adapterId}:${item.tool}`;
  return item.tool === 'search' ? key : `${key}:${capabilityKey(item)}`;
}

async function evaluate(candidates, cases, match, fuzzy) {
  const ids = new Set();
  const sources = new Set();
  const labels = new Set();
  const tools = {};
  for (const { item, capKey } of candidates) {
    const id = `${item.sourceId}:${capKey}`;
    if (ids.has(id)) throw Error(`重复的 ASG 组合 ID：${id}`);
    ids.add(id);
    sources.add(item.sourceId);
    labels.add(label(item));
    tools[item.tool] = (tools[item.tool] ?? 0) + 1;
  }
  const search = async query => (await fuzzy(candidates, { query, limit: 5 })).results.map(label);
  const questions = [], unrelated = [];
  for (const { query, targets } of cases.questions) {
    const top5 = await search(query);
    const rank = top5.findIndex(key => targets.includes(key)) + 1;
    questions.push({ query, targets, missing: targets.filter(key => !labels.has(key)), top5, rank: rank || null });
  }
  for (const query of cases.unrelated) unrelated.push({ query, top5: await search(query) });
  const hits = k => questions.filter(q => q.rank !== null && q.rank <= k).length;
  const natural = { total: questions.length, top1: hits(1), top3: hits(3), top5: hits(5),
    noTarget: questions.filter(q => q.missing.length === q.targets.length).length };
  const negative = { total: unrelated.length, falsePositives: unrelated.filter(q => q.top5.length).length };

  // 用默认匹配验证完整 ID 的优先级；源 ID 可对应多条能力，单独用 exact 验证首位来源。
  const failedIds = [];
  for (const query of ids) {
    const [first] = match(candidates, { query, limit: 1 }).results;
    if (!first || `${first.sourceId}:${capabilityKey(first)}` !== query) failedIds.push(query);
  }
  const failedSources = [...sources].filter(query =>
    match(candidates, { query, match: 'exact', limit: 1 }).results[0]?.sourceId !== query);
  const exact = { total: ids.size, top1: ids.size - failedIds.length, failedIds,
    sources: sources.size, sourceTop1: sources.size - failedSources.length, failedSources };
  return { tools, natural, negative, exact, questions, unrelated };
}

async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    work: { type: 'string' }, overlay: { type: 'string' }, gateway: { type: 'string' }, cases: { type: 'string' },
    help: { type: 'boolean' }, 'local-e5': { type: 'boolean' },
  } });
  if (values.help) return console.log(usage);
  const gateway = values.gateway ?? process.env.ASG_GATEWAY_ROOT;
  if (!gateway) throw Error('请设置 ASG_GATEWAY_ROOT 或指定 --gateway');
  if (positionals.length !== (values.work ? 0 : 1)) throw Error(usage);
  const catalog = resolve(gateway, 'dist/capabilities/catalog.js');
  const ranking = resolve(gateway, 'dist/capabilities/ranking.js');
  const catalogSha256 = hash(readFileSync(catalog));
  const rankingSha256 = existsSync(ranking) ? hash(readFileSync(ranking)) : undefined;
  const { matchCapabilityCandidates, matchCapabilityCandidatesAsync, collectCapabilityMatchFields } = await import(pathToFileURL(catalog));
  const adapters = loadBatch(values.work ?? positionals[0]);
  const replaced = [];
  if (values.overlay) {
    for (const [id, data] of loadBatch(values.overlay)) {
      if (!adapters.has(id)) throw Error(`覆盖批次含基线外的适配器：${id}`);
      adapters.set(id, data);
      replaced.push(id);
    }
  }
  const candidates = [...adapters.keys()].sort().flatMap(id => {
    const { manifest, capabilities } = adapters.get(id);
    return capabilities.map(row => candidate(manifest, row, collectCapabilityMatchFields));
  });
  const cases = json(values.cases ?? join(import.meta.dirname, 'cases.json'));
  if (!cases.questions?.length || cases.questions.some(q=>!q.query?.trim() || !q.targets?.length) || !Array.isArray(cases.unrelated)) {
    throw Error('题库必须提供 questions（含 query、targets）和 unrelated');
  }
  let fuzzy = matchCapabilityCandidates;
  const semantic = { enabled: !!values['local-e5'], queries: 0, passages: 0, errors: 0 };
  if (semantic.enabled) {
    const { createEmbeddingProvider } = await import(pathToFileURL(resolve(gateway, 'dist/search/embedding/provider.js')));
    const provider = createEmbeddingProvider({ provider:'openai', baseUrl:'http://127.0.0.1:18081/v1', apiKey:'',
      model:'intfloat/multilingual-e5-small', dim:384, timeoutMs:30000, batchSize:32, concurrency:1, maxInputChars:2000 });
    const embeddingProvider = { ...provider, async embed(texts, kind, signal) {
      const result = await provider.embed(texts, kind, signal);
      if (!result.ok) semantic.errors++;
      else semantic[kind === 'query' ? 'queries' : 'passages'] += texts.length;
      return result;
    }};
    fuzzy = (rows, opts) => matchCapabilityCandidatesAsync(rows, { ...opts, embeddingProvider });
  }
  const results = await evaluate(candidates, cases, matchCapabilityCandidates, fuzzy);
  if (semantic.enabled && (!semantic.queries || !semantic.passages || semantic.errors)) throw Error(`语义检索未可靠运行：${JSON.stringify(semantic)}`);
  const report = {
    node: process.version, gateway: json(join(gateway, 'package.json')).version,
    catalogSha256, rankingSha256, casesSha256: hash(JSON.stringify(cases)),
    candidatesSha256: hash(JSON.stringify(candidates)), adapters: adapters.size, capabilities: candidates.length,
    semantic,
    replaced: replaced.sort(), ...results,
  };
  const { natural: q, negative: n, exact: e } = results;
  console.error(`${report.adapters} 个适配器（覆盖 ${replaced.length} 个），${report.capabilities} 条能力；` +
    `自然语言 Top1/3/5：${q.top1}/${q.top3}/${q.top5}（共 ${q.total} 题，缺全部目标 ${q.noTarget}）；` +
    `无关误召回 ${n.falsePositives}/${n.total}；组合 ID ${e.top1}/${e.total}；源 ID ${e.sourceTop1}/${e.sources}`);
  console.log(JSON.stringify(report, null, 2));
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
