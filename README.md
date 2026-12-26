# ASG Adapters

ASG 的 `official` 仓库从 `main` 读取[首批已发布的 689 个适配器](catalog/README.md)（[仓库描述](repository.json) · [机器目录](catalog/index.json) · [上游变更快照](batches/001/changes.jsonl)）。第二、三批的生成与验收记录见下方各批次页面。

[第三批：国内外知名软件，各 50 个](batches/003/README.md) · `node factory/pipeline.mjs list --batch 003` 查看，`node factory/pipeline.mjs run --batch 003 --all --jobs 4 --retries 1 --work .runs/apps-003 --resume` 生产。省略 `--batch` 默认使用第二批。

**[调整唯一生成提示词](prompts/adapt.md) · [能力契约](docs/capability-contract.md) · [第二批名单](batches/002/selection.jsonl) · [第二批统计与实测](batches/002/README.md) · [全目录发现基准](bench/README.md) · [第一批生成基线](batches/001/baseline.md) · [手动流水线](.github/workflows/batch.yml) · [Open-Meteo 实验](test/open-meteo.md)**

一个 MCP 一个 OpenCode 工作区。生产和盲测默认使用 `opencode-go/deepseek-v4.1-flash`，可用 `ASG_FACTORY_MODEL=提供商/模型` 切换，档位由 `ASG_FACTORY_VARIANT` 单独指定。自定义提供商需要通过 `ASG_FACTORY_CLI` 指向为隔离环境配置好该提供商的 CLI 入口。Agent 可读写文件、克隆关联项目、运行构建和实验工具。多个 MCP 可并行，每次修改提示词重新运行时，上一份工作区会保存在旁边，报告记录提示词摘要、模型各步用量和各轮结果。

```text
固定提交 → OpenCode：探索依赖、判定部署、扰动上游、根据两张图写适配器
         → 校验部署依赖 DAG 和业务对象 DAG
         → IF 完全托管 HTTP：直接绑定；否则按拓扑顺序调用打包工具组
         → 按业务 DAG 回放 → 新目录安装 → ASG 加载和发现 → 本地 MCP 冷启动
         → 可选正式业务调用 → 交付包（失败把反例交给同一工作区修复）
```

## 使用

构建机使用 Linux、Node.js 24+、Git、flock、系统 tar 和上游需要的编译工具。原基线使用 [ASG 0.7.0-rc.1](https://github.com/djasdh/agent_search_gateway/tree/8c15c4484595ec64ae307c78de27516376c78167)。对象别名与混合发现使用[配套网关提交](https://github.com/djasdh/agent_search_gateway/tree/bd36fe0dbfd45ba771982bce0a14ccab26b27eee)（`npm ci`、`npm run build`），将 `ASG_GATEWAY_ROOT` 指向本地构建；Actions 默认使用该提交，可用 `gateway_ref` 覆盖。源码版需设置 `ASG_PYTHON`，Python 上游要与目标解释器及平台匹配。默认词法检索离线运行，语义增强按需启用。

工厂使用 `.runs/.cli/opencode`（2.6.6，运行 `npm run setup:cli` 获取），每次生成有独立的临时 HOME、配置、缓存、状态目录、服务、TMPDIR 和会话库，位于 `<work>/.workers/`，结束后清理；子进程环境会剔除个人 `OPENCODE_*`、`XDG_*` 和 `ASG_FACTORY_*` 变量。这是目录与变量隔离，不是操作系统级沙箱。工厂仅从环境变量 `ASG_FACTORY_MODEL_KEY` 获取 Go 密钥，不读取个人登录；Actions 使用同名 secret。`ASG_FACTORY_VARIANT` 可选 `low`、`high`、`max`。

```sh
npm ci
npm run setup:cli
export ASG_GATEWAY_ROOT=/path/to/agent_search_gateway
export ASG_PYTHON="$(command -v python3)"
npm test
node factory/pipeline.mjs list
```

`prepare` 只取源码；`run` 才调用模型。可传第二批 ID 或 GitHub 地址（追加 `#提交SHA` 固定版本，省略时解析 HEAD）。新 URL 的 ID 保留所有者并去掉通用协议词，例如 `https://github.com/cmer81/open-meteo-mcp` 对应工作区 `.runs/cmer81-open-meteo`；已有批次的 ID 是稳定引用前缀，不随规则改写。`run --resume --work <原批次目录>` 会跳过模型、提示词与提交均匹配且已严格验收并有交付包的成功项；验收中断项只重新验收，失败项只使用剩余修复预算。非续跑重新生成时旧目录改名为 `<id>.previous-<时间>`。

```sh
node factory/pipeline.mjs prepare https://github.com/cmer81/open-meteo-mcp
node factory/pipeline.mjs run https://github.com/cmer81/open-meteo-mcp --retries 1
node factory/pipeline.mjs run --all --jobs 4 --retries 1 --timeout 2700
node factory/pipeline.mjs run https://github.com/cmer81/open-meteo-mcp --resume --work .runs
node factory/pipeline.mjs check .runs/cmer81-open-meteo --preflight
node factory/pipeline.mjs check .runs/cmer81-open-meteo --rebuild --smoke
```

`run` 参数：`--jobs` 并行数；`--retries` 是非基础设施验收失败后的追加修复次数（默认 1，基础设施错误不重试），预算记录在 `generation.json`，续跑不会重复消耗，提高预算才追加轮次；`--timeout` 是正整数秒数（默认 2700），覆盖生成和同步验收并清理任务子进程组/独立的子进程；`--smoke` 通过正式网关调用业务示例，可能需要外部账号和网络；`--resume` 仅复用同一 `adapterId`、提交、模型和提示词的记录。批次目录使用 `flock` 锁定 `<work>/resume.lock`，同一 `--work` 不能并发启动批次；`SIGINT`/`SIGTERM` 会终止任务、落盘已统计用量并释放锁。

`check` 不调用模型。`--rebuild` 从依赖 DAG 重建运行目录；`--smoke` 用正式网关执行每个业务节点的示例；`--strict` 按新生产契约检查对象/搜索能力的业务名、描述、别名、示例、引用语法和安装后的能力目录。`check` 不加 `--strict` 时保留旧交付包兼容路径，`run` 自动验收始终使用严格模式。`run` 本轮逐项结果见 `<work>/results.json`，首轮、重试、累计和回放通过率见 `<work>/summary.json`。

生产流水线由 GitHub Actions 手动触发。`selection=test` 运行测试；指定 ID（可空格分隔）或 `all` 运行第二批。默认最多同时 4 项、失败后修复一次。每个任务上传独立实验报告（含 `observations/*.trace.json`）和成功交付包，勾选 `release` 时生成 GitHub 预发布。另有[契约一致性 CI](.github/workflows/contract.yml)，在相关 PR 和 dev/main 推送时执行，只运行测试。

## 工具与证据

在任务工作区内按 `task.json` 的 `tools` 路径运行 `node <工具路径> '<JSON>'`，详细例子见[生成提示词](prompts/adapt.md)与[能力契约](docs/capability-contract.md)。`kit` 可一次接收单条请求或 `@requests.json` 数组，按顺序执行批量操作；默认只回显截断摘要，`"save":"sample_1"` 把完整结果存入 `observations/previews/sample_1.json`。已有包仅需补充业务描述与别名时，参考[提取、补充、校验流程](bench/README.md#已有交付包升级)。

`{"op":"lint"}` 与 `check <目录> --preflight` 共用严格预检。文件写完即可调用，按已有输入执行，缺前置条件返回 `blocked`，有确定错误返回 `failed`，二者退出码均非零。提供已编译的 `ASG_GATEWAY_ROOT` 才能完成网关规则。预检在临时目录加载入口并用已保存样本回放，不执行构建、安装或真实业务调用。完整验收重新读取工作区；预检不通过就不会构建。`{"op":"build"}` 构建后直接检查本地 MCP，`{"op":"runtime"}` 仅复查已有运行包。三个检查命令在工作区写入 `<op>.report.json`，检查结果不截断。全部可独立修复的问题和阻塞项通过 `failure.json` 一并返回修复轮。

| 文件 | 作用 |
| --- | --- |
| `factory/pack.mjs` | Node/TS、Python、Go、Rust、C/C++、Java、.NET、资源、特殊命令、组装及压缩。`dependency.dag.json` 中每个 `steps[]` 是一个请求。 |
| `factory/probe.mjs` | `inspect` 列出工具，`invoke` 实调，`perturb` 对照输入，`observe` 从实际响应生成节点和回放证据，`resolve/search` 拦截或调用，`compare` 比对路径。 |
| `factory/dag.mjs` | 校验两图、拓扑排序、引用及 manifest 覆盖，复跑基线、扰动、注入失败和字段断言。 |
| `factory/perturbation.mjs` | [对直映对象逐叶扰动并诊断重复来源](docs/capability-contract.md#回放单字段扰动与来源诊断)。`phase` 区分基线与扰动，`sourceHints` 汇总经独立对照命中的候选来源，详细字段差异保留在 `issues`。 |
| `factory/contract.mjs`、`factory/gateway-check.mjs` | 生成和验收共用的规则表，调用正式网关的清单解析、来源校验、V1 加载器和能力描述。新增规则须同步提供 `test/contract.test.mjs` 反例。 |
| `factory/runtime.mjs` | 拓扑构建、入口检查、本地冷启动与工具枚举。不同分支独立收集错误，依赖失败的节点列为阻塞。 |
| `factory/kit.mjs` | 生成期批量工具入口，支持 `build`、`inspect`、`invoke`、`perturb`、`observe`、`contrast`、`resolve`、`search`、`roundtrip`、`compare`、`lint`。CLI 在工作区 `kit.jsonl` 记录操作、工具名、节点、耗时和执行状态，供跨任务比较。 |
| `factory/build-cache.mjs` | 单项修复期间可复用正式构建的运行目录，限纯资源复制、无依赖 Python 入口与组装。复核输入、DAG、任务和运行目录字节；自定义命令、编译和安装依赖一律重建。 |
| `factory/pipeline.mjs` | 调度、分流、按图重建、复核、反馈和汇总。 |
| `factory/install.mjs` | 交付包自带的安装入口。把具体命令和路径写到目标机的本地 V1 仓库，调用 ASG 的 `install()` 和 `discover()`。 |

`observe` 的 `markers` 将原始结果字段映射到适配器输出。`from: "content.0.text.$json.results.0.id"` 表示先解析第一段 MCP 文本内的 JSON，再读取首行 ID。`to: "data.results.0.id"` 是对应输出。字段映射与业务边界由 Agent 提出；工具记录并回放输入和响应，不把没有观测到的业务算作覆盖。真实观测保存到 `observations/<节点ID>.trace.json`，包含会话、原始运行、字段标记和摘要，供回放重建基线；模拟实验必须单独标记。缺少凭据、文件缺失、模拟或摘要不得核对时，节点/证据保持 `unknown`，不能当作通过。

`generation.json` 的 `generated` 表示流水线完成；`report.json` 中 `replay` 是样本回放结论（`passed`/`failed`/`unknown`），`inspections` 是本地工具目录检查，`gateway.smoke` 是有限的正式调用记录。回放通过只代表给定样本和观测可复现，`--smoke` 只执行声明示例，缺凭据、模拟、`unknown` 均不能作为线上业务正确的证明。`unknown` 保留在报告中；有反例则触发修复。`deployment.json` 的 `fullyRemote:null` 不能交付。生成成功、回放通过、安装加载、能力发现和正式抽测是不同指标；[第二批说明](batches/002/README.md)记录口径差异，[发现基准](bench/README.md)只衡量候选发现，不判断业务结果。

## 安装交付包

解压下载的 `<id>.tar.gz`，或直接进入本地 `.runs/<id>/delivery/`，执行：

```sh
node install.mjs /path/to/asg-config-root /path/to/compiled-asg
```

安装脚本复用网关的 YAML 依赖和解释器。运行包按内容摘要解压到 `data/runtimes/`；用户数据在 `data/runtime-data/<id>/`，本地适配器仓库在 `data/adapter-repositories/<id>/`。适配器最终由网关放入 `data/extensions/<id>/`。纯远端包没有运行归档。更换机器需在目标机重新执行安装脚本，不能直接复制已写入绝对路径的配置。安装器遵循 ASG 的同源同版本复用规则，兼容旧版交付包。
