import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { evidence, evaluate } from '../bench/blind.mjs';
import cases from '../bench/blind-cases.json' with { type: 'json' };

const get = id => cases.find(c => c.id === id);
const decide = actions => async () => JSON.stringify(actions.shift());

test('25 道独立需求按平台交错，首次提示不暴露目标和隐藏条件', async () => {
  assert.equal(new Set(cases.map(c => c.id)).size, 25);
  assert.equal(new Set(cases.map(c => c.question)).size, 25);
  assert.deepEqual(Object.values(Object.groupBy(cases, c => c.adapterId)).map(g => g.length), [5,5,5,5,5]);
  for (const c of cases) {
    let prompt;
    const result = await evaluate(c, async p => { prompt = p; return '{"op":"stop"}'; }, assert.fail);
    assert.ok(prompt.includes(c.question));
    assert.doesNotMatch(prompt, /mcp-|open-websearch|refSyntax|@|评分|\.json|\.mjs/);
    assert.equal(result.state, 'failed');
    assert.equal(result.gatewayCalls, 0);
  }
});

test('编号限定在发现范围，错误操作和任意地址不会触发网关', async () => {
  const c = get('juejin-1');
  const capability = { type: c.type, refSyntax: `${c.adapterId}@${c.type}=<encodeURIComponent(articleUrl)>` };
  for (const action of [{ op: 'install' }, { op: 'fetch', id: 1, args: ['https://example.org/foo'] },
    { op: 'resolve', id: 1, ref: 'file@abc' }, { op: 'search', id: 2, query: 'abc' },
    { op: 'discover', query: '', repository: true }]) {
    const actions = [{ op: 'discover', query: '掘金' }, action, { op: 'stop' }];
    const row = await evaluate(c, decide(actions), async () => ({ result: [{ tool: 'object', sourceId: c.adapterId, capability }] }));
    assert.equal(row.gatewayCalls, 1);
    assert.equal(row.steps[1].error, '操作或参数不合法');
  }
});

test('掘金链接仅本地编码，URL、正文、请求及回执身份必须同时匹配', async () => {
  const c = get('juejin-1'), url = `https://juejin.cn/post/${c.post}`;
  const ref = `${c.adapterId}@${c.type}=${encodeURIComponent(url)}`;
  const data = { url, content: '文'.repeat(1200) + c.markers.join(' ') };
  const actions = [{ op: 'discover', query: '掘金' }, { op: 'fetch', id: 1, args: [url] }];
  const row = await evaluate(c, decide(actions), async ({ op }) => ({ result: op === 'discover' ? [{
    tool: 'object', sourceId: c.adapterId, capability: { type: c.type, refSyntax: `${c.adapterId}@${c.type}=<encodeURIComponent(articleUrl)>` },
  }] : { ok: true, ref, type: c.type, data } }));
  assert.equal(row.state, 'passed');
  const call = row.calls.at(-1);
  assert.equal(call.params.url, ref);
  for (const change of [{ ok: false }, { ref: 'other@article=1' }, { type: 'webpage' },
    { data: { ...data, url: url + '1' } }, { data: { url, content: '文'.repeat(1200) } }]) {
    assert.equal(evidence(c, { ...call, result: { ...call.result, ...change } }), undefined);
  }
});

test('搜索后凭候选编号读取详情；仅命中发现、同名错码均不算成功', async () => {
  const c = get('rail-2');
  const ref = `${c.adapterId}@station=AOH`;
  const actions = [{ op: 'discover', query: '车站' }, { op: 'search', id: 1, query: 'AOH' }, { op: 'resolve', id: 2 }];
  const replies = [[{ tool: 'search', sourceId: `gateway.search:${c.adapterId}`, capability: {} }],
    [{ ref, text: '上海虹桥（AOH）' }], { ok: true, ref, type: 'station', data: { station_code: 'AOH', station_name: '上海虹桥', city: '上海' } }];
  const prompts = [];
  const row = await evaluate(c, p => { prompts.push(p); return JSON.stringify(actions.shift()); }, async () => ({ result: replies.shift() }));
  assert.equal(row.state, 'passed');
  assert.equal(row.firstRank, null);
  assert.deepEqual(row.calls[2].params, { ref });
  assert.doesNotMatch(prompts.join(''), /mcp-|@station|gateway\.search/);
  row.calls[2].result.data.station_code = 'VNP';
  assert.equal(evidence(c, row.calls[2]), undefined);
});

test('同一来源的两次查询可以分别确认两个车站', async () => {
  const c = get('rail-1');
  const actions = [{op:'discover',query:'铁路'}, {op:'search',id:1,query:'北京南'}, {op:'search',id:1,query:'上海虹桥'}];
  const replies = [[{tool:'search',sourceId:`gateway.search:${c.adapterId}`,capability:{}}],
    [{ref:`${c.adapterId}@station=VNP`,text:'北京南（VNP）'}], [{ref:`${c.adapterId}@station=AOH`,text:'上海虹桥（AOH）'}]];
  const row = await evaluate(c, decide(actions), async () => ({result:replies.shift()}));
  assert.equal(row.gatewayCalls,3);
  assert.equal(row.state,'passed');
});

test('发现非通用搜索类别时传递类别；已经编码的原始链接只编码一次', async () => {
  const arxiv = get('arxiv-1');
  const search = await evaluate(arxiv, decide([{op:'discover',query:'论文'},{op:'search',id:1,query:'attention'},{op:'stop'}]),
    async ({op}) => ({result:op==='discover'?[{tool:'search',sourceId:'gateway.search:papers',capability:{category:'science'}}]:[]}));
  assert.deepEqual(search.calls[1].params.categories,['science']);
  const c = get('juejin-1'), url = encodeURIComponent(`https://juejin.cn/post/${c.post}`);
  const row = await evaluate(c, decide([{op:'discover',query:'掘金'},{op:'fetch',id:1,args:[url]},{op:'stop'}]),
    async ({op})=>({result:op==='discover'?[{tool:'object',sourceId:c.adapterId,capability:{type:c.type,refSyntax:`${c.adapterId}@${c.type}=<encodeURIComponent(articleUrl)>`}}]:{ok:false}}));
  assert.equal(row.calls[1].params.url,`${c.adapterId}@${c.type}=${url}`);
});

test('坏 JSON、空结果均有界，失败保留 Token 和错误码', async () => {
  const c = get('arxiv-1');
  const invalid = await evaluate(c, async (_,usage) => { usage.push({ input: 3 }); return '说明 {"op":"discover"}'; }, assert.fail);
  assert.equal(invalid.modelCalls, 2);
  assert.equal(invalid.tokens.input, 6);
  assert.equal(invalid.gatewayCalls, 0);
  const empty = await evaluate(c, async () => '{"op":"discover","query":"paper"}', async () => ({ error: 'UNAVAILABLE' }));
  assert.equal(empty.state, 'failed');
  assert.equal(empty.gatewayCalls, 6);
  assert.equal(empty.reason, 'UNAVAILABLE');
});

test('CLI 替身端到端：隔离、并行、排名、用量、失败重跑与成功跳过', { skip: process.platform === 'win32' }, t => {
  const dir = mkdtempSync(join(tmpdir(), 'blind-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const root = join(dir, 'root'), work = join(dir, 'reports'), cli = join(dir, 'mock');
  mkdirSync(root);
  mkdirSync(join(dir, 'dist/cli'), { recursive: true });
  writeFileSync(join(root, 'gateway.yaml'), '');
  writeFileSync(cli, `#!/usr/bin/env node
const fs = require('node:fs');
const prompt = fs.readFileSync(0, 'utf8');
const env = process.env;
const agent = JSON.parse(fs.readFileSync(env.XDG_CONFIG_HOME + '/opencode/opencode.json')).agents.selector;
if (!['--archived','--standalone','selector','opencode-go/deepseek-v4.1-flash#low'].every(v => process.argv.includes(v)) || process.argv.includes('--auto')) process.exit(3);
if (agent.permissions[0].effect !== 'deny' || agent.permissions[0].action !== '*') process.exit(4);
if (env.OPENCODE_API_KEY !== 'mock-key' || env.ASG_FACTORY_MODEL_KEY || env.OPENCODE_SESSION_ID || env.ASG_GATEWAY_ROOT || env.OPENCODE_CONFIG) process.exit(5);
if (!process.cwd().startsWith(env.HOME+'/') || fs.readdirSync('.').length || /@|mcp-|open-websearch|refSyntax|private-mark|gateway.yaml/.test(prompt)) process.exit(6);
const rail = prompt.includes('北京南');
if (rail === prompt.includes('贵州茅台')) process.exit(7);
const op = prompt.endsWith('：[]') ? {op:'discover',query:rail?'车站':'股票'} : rail ? {op:'search',id:1,query:'北京南 上海虹桥'} : {op:'fetch',id:2,args:['SH600519']};
console.log(JSON.stringify({type:'text',part:{text:JSON.stringify(op)}}));
console.log(JSON.stringify({type:'step_finish',part:{tokens:{input:11,output:4,reasoning:2,cache:{read:7}}}}));
`, { mode: 0o755 });
  writeFileSync(join(dir, 'dist/cli/asg.js'), `
const fs = require('node:fs');
const [flag,root,py,opt,code] = process.argv.slice(2);
if (flag !== '--root' || root !== process.cwd() || py !== 'python' || opt !== '-c' || process.env.ASG_FACTORY_MODEL_KEY || process.env.OPENCODE_API_KEY || process.env.ASG_PYTHON !== '/mock/python') process.exit(2);
const {op,params} = JSON.parse(Buffer.from(code.match(/b64decode\\('([^']+)'/)[1], 'base64'));
const sourceId = 'mcp-cn-a-stock', type = 'stock_brief', ref = sourceId+'@'+type+'=SH600519';
let result;
if (op === 'discover') result = [{tool:'search',sourceId:'gateway.search:mcp-12306-mcp',description:'private-mark'}, {tool:'object',sourceId, capability:{type,refSyntax:sourceId+'@'+type+'=<symbol>',examples:['private-mark']}}];
if (op === 'search' && params.engines[0] === 'gateway.search:mcp-12306-mcp') result = [{ref:'mcp-12306-mcp@station=VNP',text:'北京南（VNP）'},{ref:'mcp-12306-mcp@station=AOH',text:'上海虹桥（AOH）'}];
if (op === 'fetch' && params.url === ref) result = {ok:true,type,ref,data:{symbol:'SH600519',name:'贵州茅台',dataDate:'2026-12-25',report:fs.existsSync('ready')?'贵州茅台 SH600519 2026-12-25 ## 价格\\n- 当日: 123.45':''}};
if (op === 'discover' || op === 'search') result = {page:1,page_size:10,total:result.length,total_pages:1,results:result};
console.log('BLIND_RESULT '+JSON.stringify({result}));
`);
  const env = { PATH: process.env.PATH, ASG_FACTORY_MODEL_KEY: 'mock-key', ASG_FACTORY_CLI: cli,
    ASG_GATEWAY_ROOT: dir, ASG_PYTHON: '/mock/python', ASG_FACTORY_VARIANT: 'low', OPENCODE_SESSION_ID: 'private', OPENCODE_CONFIG: 'private' };
  const run = (...extra) => execFileSync(process.execPath, [join(import.meta.dirname, '../bench/blind.mjs'),
    '--work',work,'--root',root,'--jobs','2','--limit','2',...extra], { env, stdio: 'pipe' });
  const read = name => JSON.parse(readFileSync(join(work, name + '.json')));
  assert.throws(() => run(), err => err.status === 1);
  assert.equal(read('summary').passed, 1);
  assert.equal(read('stock-1').state, 'failed');
  const rail = read('rail-1');
  writeFileSync(join(work, 'rail-1.json'), JSON.stringify({ ...rail, retained: true }));
  writeFileSync(join(root, 'ready'), '');
  run('--resume');
  assert.equal(read('rail-1').retained, true);
  const summary = read('summary');
  assert.equal(summary.passed, 2);
  assert.equal(summary.top1, 1);
  assert.equal(summary.top5, 2);
  assert.equal(summary.modelCalls, 4);
  assert.equal(summary.gatewayCalls, 4);
  assert.deepEqual(summary.tokens, { input: 44, output: 16, reasoning: 8, cache: { read: 28, write: 0 } });
  assert.equal(read('stock-1').evidence.price, '123.45');
  assert.doesNotMatch(JSON.stringify(read('results')), /mock-key/);
  run('--resume','--adapter','mcp-cn-a-stock','--limit','1');
  assert.deepEqual(read('results').map(r => r.id), ['stock-1']);
});

test('发现的自描述经匿名化传给模型，保留参数格式、示例参数、描述与别名', async () => {
  const c = get('stock-1');
  const cap = { type: 'stock', refSyntax: 'mcp-cn-a-stock@stock=<symbol>?view=<brief|medium|full>&benchmarks=<symbols>',
    examples: ['mcp-cn-a-stock@stock=SH600000', 'mcp-cn-a-stock@stock=SZ000001?view=medium'],
    description: '读取单只A股行情研究报告。必填 symbol；可选 query 参数 view 控制数据深度。',
    aliases: ['A股个股', '股票行情'] };
  const prompts = [];
  const actions = [{ op: 'discover', query: '股票' }, { op: 'stop' }];
  const row = await evaluate({ ...c, type: 'stock' }, async p => {
    prompts.push(p);
    return JSON.stringify(actions.shift());
  }, async () => ({ result: [{ tool: 'object', sourceId: c.adapterId, capability: cap }] }));
  assert.equal(row.firstRank, 1);
  const historyPrompt = prompts[1];
  assert.ok(historyPrompt.includes('stock=<symbol>?view=<brief|medium|full>&benchmarks=<symbols>'));
  assert.ok(historyPrompt.includes('SZ000001?view=medium'));
  assert.ok(historyPrompt.includes('可选 query 参数 view'));
  assert.ok(historyPrompt.includes('A股个股'));
  assert.doesNotMatch(historyPrompt, /mcp-cn-a-stock|@|refSyntax/);
  assert.doesNotMatch(prompts[0], /mcp-cn-a-stock|@|brief\|medium\|full/);
});

test('新版 A 股 query 地址与返回字段兼容，旧版回执仍通过，并严格核对深度内容', async () => {
  const textFor = (view) => [
    '# 基本数据', '- 股票代码: SH600519', '- 股票名称: 贵州茅台', '- 数据日期: 2026-12-25',
    '# 交易数据', '## 价格', '- 当日: 123.450 最高: 125.000',
    ...(view === 'brief' ? [] : ['# 财务数据', '| 主营收入(亿元) | 100.00 | 200.00 |', '| 净利润(亿元) | 50.00 | 60.00 |']),
    ...(view === 'full' ? ['# 技术指标', '- MACD形态: 红柱区间 (Bar: +0.50)', '- 摆动指标: RSI(6)常态 (61.0)'] : []),
  ].join('\n');
  const c = { ...get('stock-1'), type: 'stock' };
  const actions = [{ op: 'discover', query: '股票' }, { op: 'fetch', id: 1, args: ['SH600519', 'brief'] }];
  const ref = 'mcp-cn-a-stock@stock=SH600519?view=brief';
  const reply = { ok: true, ref, type: 'stock', data: { symbol: 'SH600519', name: '贵州茅台', view: 'brief', data_date: '2026-12-25', text: textFor('brief') } };
  const row = await evaluate(c, decide(actions), async ({ op }) => ({ result: op === 'discover' ? [{
    tool: 'object', sourceId: c.adapterId, capability: { type: 'stock',
      refSyntax: 'mcp-cn-a-stock@stock=<symbol>?view=<brief|medium|full>&benchmarks=<symbols>',
      examples: ['mcp-cn-a-stock@stock=SH600519', 'mcp-cn-a-stock@stock=SZ000001?view=medium'] },
  }] : reply }));
  assert.equal(row.state, 'passed');
  assert.equal(row.calls[1].params.url, ref);
  assert.equal(row.evidence.price, '123.450');
  assert.equal(evidence(c, { op: 'fetch', params: { url: ref }, result: { ...reply, data: { ...reply.data, view: 'medium' } } }), undefined);
  assert.equal(evidence(c, { op: 'fetch', params: { url: ref }, result: { ...reply, data: { ...reply.data, symbol: 'SZ000001' } } }), undefined);
  assert.equal(evidence(c, { op: 'fetch', params: { url: ref }, result: { ...reply, data: { ...reply.data, text: textFor('medium') } } }), undefined);
  const medium = { ...get('stock-2'), type: 'stock' };
  const mref = 'mcp-cn-a-stock@stock=SZ002594?view=medium';
  const mdata = { symbol: 'SZ002594', name: '比亚迪', view: 'medium', data_date: '2026-12-25', text: textFor('medium').replaceAll('SH600519', 'SZ002594').replaceAll('贵州茅台', '比亚迪') };
  assert.equal(evidence(medium, { op: 'fetch', params: { url: mref }, result: { ok: true, ref: mref, type: 'stock', data: mdata } })?.profit, '50.00');
  const old = { symbol: 'SH600519', name: '贵州茅台', dataDate: '2026-12-25', report: textFor('brief') };
  assert.equal(evidence(c, { op: 'fetch', params: { url: 'mcp-cn-a-stock@stock_brief=SH600519' }, result: { ok: true, ref: 'mcp-cn-a-stock@stock_brief=SH600519', type: 'stock_brief', data: old } })?.price, '123.450');
});

test('新版铁路 query、掘金数字 ID 与 YouTube 返回结构均按实际标识和内容核对', () => {
  const date = '2026-12-27';
  const boardRef = `mcp-12306-mcp@ticket_board=${date}?from=VNP&to=AOH`;
  const item = { ref: `mcp-12306-mcp@ticket=24000000G10L?date=${date}&from=VNP&to=AOH`, train_no: '24000000G10L',
    start_train_code: 'G1', start_date: date, from_station_telecode: 'VNP', to_station_telecode: 'AOH',
    prices: [{ seat_name: '二等座', num: '有', price: 598 }] };
  const board = { date, from: 'VNP', to: 'AOH', items: [item] };
  assert.equal(evidence({ ...get('rail-3'), date }, { op: 'fetch', params: { url: boardRef }, result: { ok: true, ref: boardRef, type: 'ticket_board', data: board } })?.trains, 1);
  assert.equal(evidence({ ...get('rail-3'), date }, { op: 'fetch', params: { url: boardRef }, result: { ok: true, ref: boardRef, type: 'ticket_board', data: { ...board, items: [{ ...item, train_no: 'other' }] } } }), undefined);
  const ticketRef = item.ref;
  assert.equal(evidence({ ...get('rail-4'), date }, { op: 'fetch', params: { url: ticketRef }, result: { ok: true, ref: ticketRef, type: 'ticket', data: item } })?.train, 'G1');
  assert.equal(evidence({ ...get('rail-4'), date }, { op: 'fetch', params: { url: ticketRef }, result: { ok: true, ref: ticketRef, type: 'ticket', data: { ...item, prices: [{ seat_name: '二等座', num: '有', price: 0 }] } } }), undefined);
  const routeRef = `mcp-12306-mcp@train_route=G1?date=${date}`;
  const stops = [{ station_name: '北京南', station_train_code: 'G1', arrive_time: '----', start_time: '06:30' },
    { station_name: '济南西', station_train_code: 'G1', arrive_time: '07:30', start_time: '07:32' },
    { station_name: '上海虹桥', station_train_code: 'G1', arrive_time: '11:24', start_time: '11:24' }];
  assert.deepEqual(evidence({ ...get('rail-5'), date }, { op: 'fetch', params: { url: routeRef }, result: { ok: true, ref: routeRef, type: 'train_route', data: { train_code: 'G1', date, stops } } }), stops.map(s => s.station_name));
  assert.equal(evidence({ ...get('rail-5'), date }, { op: 'fetch', params: { url: routeRef }, result: { ok: true, ref: routeRef, type: 'train_route', data: { train_code: 'G1', date, stops: stops.map(s => ({ ...s, station_train_code: 'G2' })) } } }), undefined);
  const juejin = get('juejin-1');
  const jref = `open-websearch@juejin_article=${juejin.post}`;
  const jdata = { articleId: juejin.post, url: `https://juejin.cn/post/${juejin.post}`, content: '文'.repeat(1200) + juejin.markers.join(' ') };
  assert.ok(evidence(juejin, { op: 'fetch', params: { url: jref }, result: { ok: true, ref: jref, type: 'juejin_article', data: jdata } }));
  assert.equal(evidence(juejin, { op: 'fetch', params: { url: jref }, result: { ok: true, ref: jref, type: 'juejin_article', data: { ...jdata, articleId: '1' } } }), undefined);
  const yt = get('youtube-2');
  const yref = `mcp-youtube-transcript@languages?video=${yt.video}`;
  const langs = ['en ("English")[TRANSLATABLE]', 'zh-CN ("Chinese (China)")[TRANSLATABLE]', 'zh-TW ("Chinese (Taiwan)")[TRANSLATABLE]'];
  assert.deepEqual(evidence(yt, { op: 'fetch', params: { url: yref }, result: { ok: true, ref: yref, type: 'languages', data: { video_id: yt.video, url: `https://www.youtube.com/watch?v=${yt.video}`, result: langs } } }), langs);
  const tr = get('youtube-3');
  const tref = `mcp-youtube-transcript@transcript?video=${tr.video}&lang=en`;
  const transcript = 'storyteller ' + 'a'.repeat(11000) + ' regain a kind of paradise';
  assert.equal(evidence(tr, { op: 'fetch', params: { url: tref }, result: { ok: true, ref: tref, type: 'transcript', data: { video_id: tr.video, title: tr.title, url: `https://www.youtube.com/watch?v=${tr.video}`, transcript, next_cursor: null } } })?.length, transcript.length);
  assert.equal(evidence(tr, { op: 'fetch', params: { url: tref }, result: { ok: true, ref: tref, type: 'transcript', data: { video_id: 'other', title: tr.title, url: `https://www.youtube.com/watch?v=${tr.video}`, transcript, next_cursor: null } } }), undefined);
});

test('中文占位、URL 编码与可选附加参数都按发现的参数格式生成地址', async () => {
  const c = { ...get('rail-3'), date: '2026-12-27', question: '请查询 2026-12-27 从北京南到上海虹桥的直达火车车次和余票列表。' };
  const cap = { type: 'ticket_board',
    refSyntax: 'mcp-12306-mcp@ticket_board?date=<yyyy-MM-dd>&from=<出发车站码>&to=<到达车站码>[&train_filter_flags=G][&sort_flag=startTime][&sort_reverse=false][&limited_num=10]',
    examples: ['mcp-12306-mcp@ticket_board?date=2026-12-27&from=VNP&to=AOH', 'mcp-12306-mcp@ticket_board?date=2026-12-28&from=VNP&to=AOH&train_filter_flags=G&limited_num=5'] };
  const getUrl = async args => {
    const actions = [{ op: 'discover', query: '火车票' }, { op: 'fetch', id: 1, args }, { op: 'stop' }];
    const calls = [];
    await evaluate(c, decide(actions), async req => {
      calls.push(req);
      return req.op === 'discover' ? { result: [{ tool: 'object', sourceId: c.adapterId, capability: cap }] } : { error: 'UPSTREAM' };
    });
    return calls[1].params.url;
  };
  assert.equal(await getUrl(['2026-12-27', 'VNP', 'AOH']), 'mcp-12306-mcp@ticket_board?date=2026-12-27&from=VNP&to=AOH');
  assert.equal(await getUrl(['2026-12-27', 'VNP', 'AOH', 'G']), 'mcp-12306-mcp@ticket_board?date=2026-12-27&from=VNP&to=AOH&train_filter_flags=G');
  const city = { ...get('rail-2'), question: '北京有哪些火车站？' };
  const cityActions = [{ op: 'discover', query: '城市' }, { op: 'fetch', id: 1, args: ['北京'] }, { op: 'stop' }];
  const cityCalls = [];
  await evaluate(city, decide(cityActions), async req => {
    cityCalls.push(req);
    return req.op === 'discover' ? { result: [{ tool: 'object', sourceId: city.adapterId, capability: {
      type: 'city', refSyntax: 'mcp-12306-mcp@city?name=<URL编码的中文城市名>',
      examples: ['mcp-12306-mcp@city?name=%E5%8C%97%E4%BA%AC', 'mcp-12306-mcp@city?name=%E4%B8%8A%E6%B5%B7'] } }] } : { error: 'UPSTREAM' };
  });
  assert.equal(cityCalls[1].params.url, 'mcp-12306-mcp@city?name=%E5%8C%97%E4%BA%AC');
});
