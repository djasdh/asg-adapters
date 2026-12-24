# ASG Adapters

将 MCP 的信息读取能力转换为 [ASG](https://github.com/djasdh/agent_search_gateway) 可用的业务对象。一个上游一个生成会话，可通过 `fetch(ref)` 直接读取。按对象报告实测结果，缺少凭据照样收录。

**[浏览适配器](catalog/README.md) · [机器目录](catalog/index.json) · [不兼容报告](catalog/incompatible.json) · [仓库描述](repository.json) · [首批选材](batches/001/selection.jsonl) · [运行进度](batches/001/report.md) · [Actions](https://github.com/djasdh/asg-adapters/actions)**

## 适配器只提供业务原子能力

一次调用只完成调用者指定的一项搜索或读取。**判断是否原子，看要不要替调用者做下一步业务选择，不看调用了几次 MCP。** 当前工厂只生成 MCP 适配器，沿用 Extension V2 的 `services` 与 `ctx.mcp.call`。平台特有的标识转换和必要调用顺序写在适配器的 `index.mjs` 里，ASG 只负责分发与调用。

| 调用者要什么 | 适配器负责 | 留给 Agent 的 Python 脚本 |
| --- | --- | --- |
| 读取指定视频的字幕 | 如上游直接接受 BV 号，就直接读；如必须转换标识，就在本次读取内完成 | 要不要继续读评论、分析或导出 |
| 按应用名读取部署状态 | 唯一定位应用 ID 后读取状态；可用 `links` 指向日志 | 是否继续读取日志、如何排查问题 |
| 按关键词找对象 | 返回候选 `ref`；不能把模糊搜索第一名当成精确对象 | 选哪个、读几个、如何筛选或合并 |

验收时从已知 `ref` 直接读取，不要求先搜索或先打开父对象。示例必须返回自己声明的业务类型；其他对象通过引用单独读取。测试可以模拟 MCP，检查传参、必要调用顺序和失败时是否停止；模拟结果不计入真实业务验收。

关于如何判断单轮生成的适配器是否完整覆盖上游业务、在具备凭据后能否正确工作，见[适配器确定性审查问题描述](docs/adapter-review-problem.md)。

## V1 静态仓库

以下三文件要求适用于本工厂生成的 MCP 包。ASG 的通用仓库协议也支持第三方发布 HTTP、CLI 等实现；不使用 MCP 的包只需在 `adapter.json.files` 中声明 `asg-extension.json` 和 `index.mjs`。

本仓库按 [ASG Adapter Repository Protocol V1](https://github.com/djasdh/agent_search_gateway/blob/dev/docs/adapter-repository-contract.md) 组织静态元数据与索引，供 ASG 0.7.0 消费；包内统一声明 `gateway_min: "0.7.0"`。仓库根目录布局：

```text
repository.json                 # 仓库描述，catalog 固定为 catalog/index.json
catalog/index.json              # 已收录合规包的增强索引（含能力、摘要、依赖）
catalog/README.md               # 由同一份合规索引生成的人类可读列表
catalog/incompatible.json       # 未通过正式结构校验的存量目录及原因
adapters/<adapterId>/
├── adapter.json                # 生产端生成的安装元数据（不在 files 摘要内）
├── asg-extension.json          # V2 manifest，entry 固定 index.mjs
├── index.mjs                   # 单文件入口
├── gateway.yaml                # 包内私有 MCP 来源配置
├── README.md                   # 可选，不安装
├── verification.json           # 可选业务实测报告，不安装
└── generation.json             # 可选生成记录，不安装
```

- `adapter.json` 只由三个安装文件原始字节与派生依赖生成：`requires.commands` 来自私有 `gateway.yaml` 的 stdio 命令，`requires.credentials` 来自 transport `env`/`headers` 中精确的 `env:NAME` 占位（只声明名称，不含密钥值）。`catalog/index.json` 的 `packageSha256` 是 `adapter.json` 原始字节的 SHA-256。
- `catalog/index.json` 的 `capabilities` 非空：`search` 的 `sourceId`/`capability.category` 从正式 ASG 能力目录提取；`object` 的 `sourceId` 为 `adapterId` 且 `refSyntax` 来自 manifest；`fetch` 来自入口导出的抓取能力。
- `gateway.yaml` 为私有配置，只允许 `search.sources`（`type: mcp`、`adapter_only: true`）与 `extensions.<adapterId>.mcp_sources`；`asg-extension.json` 的 `services` 必须包含 `mcp`。
- `validation.json` 是发布流水线校验任务的临时报告，不写入 `adapters/`，也不属于安装文件。
- 入口必须独立单文件：不得相对/绝对引用仓库或本机文件、不得使用 `import.meta`、动态 `import()`、`require()` 或外部辅助文件。
- 私有配置与 manifest 中的搜索源身份与示例保持一致；生成提示见 [prompts/asg-contract.md](prompts/asg-contract.md)（搜索 `engine.id` 必须严格等于 `gateway.search:<engine.name>`，不能用 adapterId 替代不同的 `engine.name`）。

### 校验与重建

使用 Node.js 24+，先 `npm ci --ignore-scripts`。正式校验需要显式提供已编译的 ASG 网关 `dist`（兼容 0.6.2 与 0.7.0）：设置 `ASG_GATEWAY_ROOT` 或 `ASG_ROOT`；工作流由 `factory/runtime.sh` 下载并设置固定 0.6.2 发行包，不依赖任何个人目录。网关 0.7.0 存在 `dist/extensions/bindings.js` 时直接复用其 `parseAdapterBindings` 校验私有 `gateway.yaml` 并派生依赖；0.6.2 使用同一语义的本地校验，两者构建出的仓库索引与元数据一致。

隔离校验要求 Node 26+：Node 24 的权限模型不包含网络限制（没有 `--allow-net`），因此 `factory/validation.mjs` 会拒绝在不支持 `--allow-net` 的 Node 上运行隔离探针。CI 的 `verify`/测试步骤使用 Node 26。

```sh
# 校验单个包并写出临时 validation.json
ASG_GATEWAY_ROOT=/path/to/agent_search_gateway \
  node factory/check.mjs adapters/open-meteo-cmer81 open-meteo-cmer81 /tmp/validation.json

# 重建整个静态仓库：合规包写 adapter.json，更新 repository.json / catalog/index.json /
# catalog/README.md，未通过目录只写入 catalog/incompatible.json，不改动其业务入口、文档或实测状态
ASG_GATEWAY_ROOT=/path/to/agent_search_gateway npm run rebuild
# 等价于 node factory/rebuild.mjs
```

校验与重建的安全/一致性约束：

- 可信父进程只做目录/路径/符号链接、入口静态单文件检查、YAML 形状检查与暂存；真正导入入口在独立子进程中通过 `node --permission` 执行。
- 子进程只暴露锁定可读路径（沙箱内网关 `dist`/`scripts`、只读 `node_modules` 与仅含 manifest 和 `index.mjs` 的暂存目录），环境变量仅保留非敏感最小集合；Node 26 权限模型默认禁止写文件、网络、派生子进程、worker/native addon。权限模型是“安全带”而非完整沙箱（例如已有 fd 等限制），因此不将其宣传为绝对安全边界。
- 校验过程不执行任何上游调用或模型调用。
- `publish.mjs` 与 `rebuild.mjs` 都先完成全部预检：任何同 `adapterId`/`version` 的索引或已有 `adapter.json` 摘要变化都会在写入前拒绝；写入使用校验阶段捕获的同一批原始字节/摘要，避免校验后重读导致摘要漂移。探测工具或系统性失败时拒绝清空既有索引。
- 业务验收报告以 `adapterId`、`version`、`packageSha256` 绑定受测包。`verify_only` 写入前还会比对本轮结构校验产物、磁盘包和现有索引，身份不符则拒写。重建时只保留同一包已记录的验收状态；换包且没有匹配报告时为 `untested`。报告文件本身不参与包摘要。

### 首批存量迁移

首次执行 `npm run rebuild` 的迁移结果（2026-12-21）：365 个已生成目录中收录 245 个，排除 120 个。排除原因与逐包详情见 [catalog/incompatible.json](catalog/incompatible.json)：91 个 `LOAD_FAILED`（入口/引擎不符合正式网关加载约束，全部为 engine 的 `id` 与 `group:name` 不一致）、23 个 `GATEWAY_CONFIG_INVALID`（如 `extensions` 键名不是 `adapterId` 或来源不是 `adapter_only`）、6 个 `CAPABILITIES_EMPTY`。迁移保留所有原始目录、业务入口、README 与实测状态；仅合规包新增 `adapter.json`，并写入仓库元数据/索引/README 与报告。

## 直接读取（兼容）

V1 消费端应通过静态仓库发现、安装并加载包。旧版手动方式仍可参考：把目标目录中的 `asg-extension.json` 与 `index.mjs` 放入 ASG 安装根的 `data/extensions/<adapterId>/`，并将 `gateway.yaml` 的 `search.sources` 和 `extensions.<adapterId>.mcp_sources` 合并到主配置，按适配器说明准备上游环境并重启网关。

在 HTTP `/mcp` 的 `python` 工具中：

```python
place = fetch('open-meteo-cmer81@geocoding=Berlin')
weather = fetch(place['links']['forecast'])
print(weather['data']['daily'])
```

已知地址也可以直接 `fetch('open-meteo-cmer81@forecast=52.52,13.41')`。参见 [GitHub Runner 真实验收](adapters/open-meteo-cmer81/verification.json)。[Bilibili 首轮原稿](adapters/bilibili-mcp/) 使用上游时需安装 `mcp<2`，该版本上游依赖 FastMCP 1.x 接口。首次实测为 5 项成功、字幕失败，详见[记录](adapters/bilibili-mcp/verification.json)。

## 首批 001

2026-12-20 在 GitHub 托管 Ubuntu 上从 106,845 条原始记录选出 1,000 个唯一任务，覆盖 [16 个垂域](config/domains.json)。已有两个样本占两个名额。平台、对象标签来自规则匹配，可能缺失或误判，不代表运行时能力；具体能力以适配器声明和实测为准。

- [发现与选材](.github/workflows/discover.yml)：每天 UTC 03:37 更新官方 Registry、GitHub 和社区目录。断点与压缩快照存入 `data` 分支。首次 `version=latest`，之后按 `updated_since` 增量同步。跨来源按仓库、发布子目录、包名及端点去重，优先新平台、对象和发布方；名额不足回流。固定名单不随每日采集变化。检测登记版本和端点变更、轮换核对 GitHub 提交，变化写入 `batches/001/changes.jsonl`。
- [适配与收录](.github/workflows/batch.yml)：北京时间 2026-12-21 08:10 前禁止批量生成。08:11 起至 20:11 每两小时检查队列（GitHub 可能延迟）。按领域轮转，每轮十项，最多十并发，自动衔接下一轮。完成或已尝试失败的项目不会再生成；仅额度、认证导致未生成的项目保留待派发。手动填写 `verify_only` 可复测已收录项目，无模型调用。流程拆分为 `generate`（模型/仓库只读，不执行产物）、`verify`（仓库只读，检测 paused 生成后先运行无密钥的结构校验，再按需用上游凭据做业务验收）与 `publish`（仓库写权限，只读取 `validation.json` 与文件摘要生成 `adapter.json`/索引，绝不导入或执行未信任入口）。生成与校验产物上传只包含明确白名单文件（最终产物含 `validation.json`），不使用整个 `.out` 目录。
- [单源提示](prompts/adapt.md) + [精简 ASG 契约](prompts/asg-contract.md)：按固定提交准备 README、依赖与接口片段。批量采用 `opencode-go/deepseek-v4.1-flash#low`，每个来源一个会话，程序装配配置、检查入口，再经 ASG 正式 HTTP Python 读取对象。没有第二轮修复或审查模型。额度检查以 OpenCode Go 的 rolling、weekly、monthly 为准，不代表按次费用上限。
- [进度明细](batches/001/progress.jsonl)：`generated` 交付、`failed` 无有效产物、`paused` 未获模型额度或授权。实测单列 `passed`、`partial`、`failed`、`untested`。配置和发现通过不算业务读取通过。仅发布固定清单中的适配文件、调用状态和用量计数，生成与验收任务没有仓库写权限。

## 运行与测试

使用 Node.js 24+ 构建/发布；正式结构校验使用 Node 26+（支持 `--permission` 网络限制）。`npm ci --ignore-scripts`，`npm test`，`npm run lint`，`npm run rebuild`。测试使用离线样本与隔离加载；测试/CI 先通过 `factory/runtime.sh` 或 `ASG_GATEWAY_ROOT`/`ASG_ROOT` 提供正式网关 dist。模型凭据在 Actions Secret `ASG_FACTORY_MODEL_KEY`。平台凭据按 `UPSTREAM_<适配器ID大写并将连字符换成下划线>` 单独配置为 JSON 键值映射，仅将本源引用的 `env:NAME` 注入验收。缺失时保留产物，标注未实测。

仓库使用 MIT 许可，上游各自保留原许可。官方 Registry 元数据为 CC0 1.0，第三方包及服务不随目录再许可。
