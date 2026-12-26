# ASG 全目录能力发现基准

用 Node.js 24+ 和已编译的[配套 ASG 网关](https://github.com/djasdh/agent_search_gateway/tree/bd36fe0dbfd45ba771982bce0a14ccab26b27eee)（MIT）。在网关目录完成 `npm ci`、`npm run build` 后，从本仓库执行：

```sh
export ASG_GATEWAY_ROOT=../agent_search_gateway
node bench/discovery.mjs .runs/002-20261225-013203 > before.json
node bench/discovery.mjs .runs/002-20261225-013203 --overlay .runs/new > after.json
# 已按新版网关 scripts/local-embedding/README.md 启动本地服务后，可另测语义增强
node bench/discovery.mjs .runs/002-20261225-013203 --local-e5 > enhanced.json
# 更换题库，保持输入的适配器目录和网关版本不变
node bench/discovery.mjs .runs/002-20261225-013203 --cases bench/holdout.json > holdout.json
node bench/discovery.mjs .runs/002-20261225-013203 --cases bench/unseen.json > unseen.json
```

也可用 `--work <批次工作目录>` 或 `--gateway <ASG 根目录>`。标准输出为 JSON，标准错误输出一行摘要。只读离线运行；需要工厂工作区的报告和清单，[入库汇总](../batches/002/summary.json)本身不足以重建候选。

- 每个 `<工作目录>/<adapterId>/` 读取 `report.json` 的 `gateway.capabilities` 和 `delivery/asg-extension.json`。忽略隐藏目录、`.previous-时间戳` 和无产物的辅助目录。发现失败记录、文件不全、身份冲突或重复组合 ID 时以非零退出。
- `--overlay` 在内存中按适配器 ID 整项替换，已删除的能力不会残留。新目录可只含少数重生成项，必须是基线的子集。输出 `replaced` 列明替换范围。比较时固定网关和题库，核对 `catalogSha256`、`rankingSha256`（存在独立 `ranking.js` 时）和 `casesSha256`，用 `candidatesSha256` 区分投影后的目录。
- 以报告为准，合并清单的名称、描述、别名、引用语法、示例等文本，使用网关 `collectCapabilityMatchFields` 清洗，逐条去重。统一设为可用以隔离凭据影响。默认把整个目录传给 `dist/capabilities/catalog.js` 的 `matchCapabilityCandidates`，不加载适配器、不访问上游、不调用模型。离线合并的字段可能多于在线目录暴露的字段。`--local-e5` 改用异步混合检索入口，访问本机 `http://127.0.0.1:18081/v1`；按查询与文档分别统计编码数，推理失败则终止，避免把降级结果记为语义成绩。

## 如何看结果

1. `natural`：复用原批次的 [20 道中文题和人工指定目标](cases.json)。对象目标为 `adapterId:object:type`，搜索目标为 `adapterId:search`（接受该适配器任一搜索类别）。默认模糊匹配取前五，命中任一目标每题计一次。`top1/3/5` 都是命中题数，分母 `total` 固定。`questions` 给出目标、缺失目标、排名和前五；`rank: null` 表示前五未命中，`noTarget` 为所有目标都缺失的题数。重生成改名后需检查 `missing`，不会自动改标或剔除难题。
2. `negative`：另设 10 道与本批业务无关的请求，任意候选都算该题误召回。`falsePositives / total` 越低越好，结合正例命中看；`unrelated` 保留逐题返回结果。
3. `exact`：全量测试 `sourceId:capKey` 在默认匹配下能否排第一，`capKey` 分别取对象类型、搜索类别、抓取名称。另用 `match: 'exact'` 测试每个唯一 `sourceId` 的首位来源，使用报告中的真实 ID。`failedIds` 与 `failedSources` 列出未命中项。

基准只衡量候选发现，不判断业务结果。原版 ASG 的[运行数据与限制](../batches/002/README.md)可用作对照。

## 5 平台任务盲测

准备单独的 ASG 配置根目录，依次安装铁路、A 股、掘金、YouTube 字幕和 arXiv 的交付包。`--root` 指向同一个已安装目录。模型使用工厂的独立 CLI 与环境变量，密钥只从 `ASG_FACTORY_MODEL_KEY` 传入。

```sh
export ASG_PYTHON="$(command -v python3)"
export ASG_FACTORY_VARIANT=high
# 指向仅含这五个交付包的批次目录。共享测试根必须是新目录。
node bench/install.mjs .runs/checked --root .runs/installed --out .runs/installed.json
node bench/blind.mjs --root .runs/installed --work .runs/blind --jobs 4
```

`--limit 5` 按五个平台各取一题。可重复传 `--adapter <id>` 限定题库中的平台，再应用 `--limit`。比较生成档位时，固定盲测的 `ASG_FACTORY_MODEL` 和 `ASG_FACTORY_VARIANT`，分开记录未交付平台和已实测成绩。每题独立选择操作，最多 6 步；每步只给通用操作说明、业务需求和此前结果摘要。操作使用当题签发的句柄，程序调用正式 ASG，评分看业务回执。它测的是“在已安装目录中发现并取得目标数据”，不含仓库安装和最终自然语言答复。每题 JSON 含输入、动作、用量和网关原始回执，`results.json` 去除详细轨迹，`summary.json` 汇总首轮排名及完成数。`--resume` 复用同指纹的成功项；换包、换网关或改配置请用新工作目录。

## 已有交付包升级

原始工作区留在原地。离线审查、模型补充、发布候选与实际安装分开运行。以下命令只有 `enrich` 调用生成模型；仅向模型提供公开声明、工具名和精简业务说明，无工具访问权限。输出的别名、描述是待验证的发现信息，不能据此新增地址或假设上游可用。

```sh
old=.runs/002-20261225-013203
node bench/audit.mjs "$old" > .runs/audit.json
node factory/describe.mjs extract "$old" --out .runs/input.jsonl
node factory/enrich.mjs --input .runs/input.jsonl --work .runs/enrich --out .runs/cards.jsonl --jobs 4 --resume
node factory/describe.mjs apply "$old" --input .runs/cards.jsonl --out .runs/upgraded
node bench/compat.mjs "$old" .runs/upgraded --strict
node bench/discovery.mjs "$old" --overlay .runs/upgraded > .runs/after.json
node bench/install.mjs .runs/upgraded --out .runs/installed.json --jobs 4
```

- `audit` 按真实工作区记录检查文件、摘要、历史安装、命名与证据。`coverage` 包含类型和地址一致性，`provenance` 核对已记录的上游来源绑定，不代表找全了业务对象或输入。
- `enrich` 用 `opencode-go/deepseek-v4.1-flash#high` 逐项生成，`--limit N` 可小批试验，每项最多两次尝试，`--resume` 复用相同输入的检查点。`progress.json` 记录用量。失败不写入输出行，需按输入 ID 对账。
- `apply` 写入全新目录，保留原始入口与运行包。`objects[].aliases` 与单类别 `search_engines[].discovery` 需要新版网关。更新后的 `report.json` 是**目录投影**，不继承业务验收。测评请使用全新安装根，原版本号和新元数据组合不是原包的原位更新。
- `compat` 静态比较对象类型、引用结构、示例和搜索身份。`--strict` 遇到需要核查的删除或变更会返回非零。`install` 默认在独立测试根中逐包核对正式加载和别名投影，完成后清理临时目录；不执行上游业务。指定 `--root` 则串行安装进一个新目录并保留。
