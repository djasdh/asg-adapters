# ASG Adapters · 第二批

**[调整唯一生成提示词](prompts/adapt.md) · [第二批名单](batches/002/selection.jsonl) · [第一批生成基线](batches/001/baseline.md) · [手动流水线](.github/workflows/batch.yml) · [Open-Meteo 实验](test/open-meteo.md)**

一个 MCP 一个 OpenCode 工作区。模型固定为 `opencode-go/deepseek-v4.1-flash`。Agent 可读写文件、克隆关联项目、运行构建和实验工具。多个 MCP 可并行，每次修改提示词重新运行时，上一份工作区会保存在旁边，报告记录提示词摘要、模型各步用量和各轮结果。

```text
固定提交 → OpenCode：探索依赖、判定部署、扰动上游、根据两张图写适配器
         → 校验部署依赖 DAG 和业务对象 DAG
         → IF 完全托管 HTTP：直接绑定；否则按拓扑顺序调用打包工具组
         → 按业务 DAG 回放 → 新目录安装 → ASG 加载和发现 → 本地 MCP 冷启动
         → 可选正式业务调用 → 交付包（失败把反例交给同一工作区修复）
```

## 使用

构建机使用 Node.js 24+、Git、系统 tar、OpenCode CLI 和按上游需要的编译工具。网关使用已编译的 [ASG 0.7.0-rc.1](https://github.com/djasdh/agent_search_gateway/tree/8c15c4484595ec64ae307c78de27516376c78167) 或兼容版本（`npm ci`、`npm run build`）。源码版需设置 `ASG_PYTHON`，Python 上游要与目标解释器及平台匹配。CLI 复用本机 OpenCode Go 登录；Actions 使用 `ASG_FACTORY_MODEL_KEY`。

```sh
npm ci
export ASG_GATEWAY_ROOT=/path/to/agent_search_gateway
export ASG_PYTHON="$(command -v python3)"
npm test
node factory/pipeline.mjs list
```

`prepare` 只取源码；`run` 才调用模型。可传第二批 ID 或 GitHub 地址（追加 `#提交SHA` 固定版本，省略时解析 HEAD）。

```sh
node factory/pipeline.mjs prepare https://github.com/cmer81/open-meteo-mcp
node factory/pipeline.mjs run https://github.com/cmer81/open-meteo-mcp --retries 1
node factory/pipeline.mjs run --all --jobs 4 --retries 1
node factory/pipeline.mjs check .runs/cmer81-open-meteo-mcp --rebuild --smoke
```

`check` 不调用模型。`--rebuild` 从依赖 DAG 重建运行目录；`--smoke` 用正式网关执行每个业务节点的示例，可能需要外部账号和网络。重新生成会保留旧目录，修复重试则在当前目录进行。`run` 本轮逐项结果见 `.runs/results.json`，首轮、重试和累计成功率见 `.runs/summary.json`。

GitHub Actions 只手动触发。`selection=test` 运行测试；指定 ID（可空格分隔）或 `all` 运行第二批。默认最多同时 4 项、失败后修复一次。每个任务上传独立实验报告和成功交付包，勾选 `release` 时生成 GitHub 预发布。当前工作流在 Ubuntu x64 上原生构建。

## 工具与证据

在任务工作区内按 `task.json` 的 `tools` 路径运行 `node <工具路径> '<JSON>'`，详细例子见[生成提示词](prompts/adapt.md)。

| 文件 | 作用 |
| --- | --- |
| `factory/pack.mjs` | Node/TS、Python、Go、Rust、C/C++、Java、.NET、资源、特殊命令、组装及压缩。`dependency.dag.json` 中每个 `steps[]` 是一个请求。 |
| `factory/probe.mjs` | `inspect` 列出工具，`invoke` 实调，`perturb` 对照输入，`observe` 从实际响应生成节点和回放证据，`resolve/search` 拦截或调用，`compare` 比对路径。 |
| `factory/dag.mjs` | 校验两图、拓扑排序、引用及 manifest 覆盖，复跑基线、扰动、注入失败和字段断言。 |
| `factory/pipeline.mjs` | 调度、分流、按图重建、复核、反馈和汇总。 |
| `factory/install.mjs` | 交付包自带的安装入口。把具体命令和路径写到目标机的本地 V1 仓库，调用 ASG 的 `install()` 和 `discover()`。 |

`observe` 的 `markers` 将原始结果字段映射到适配器输出。`from: "content.0.text.$json.results.0.id"` 表示先解析第一段 MCP 文本内的 JSON，再读取首行 ID。`to: "data.results.0.id"` 是对应输出。字段映射与业务边界由 Agent 提出；工具记录并回放输入和响应，不把没有观测到的业务算作覆盖。

`generation.json` 的 `generated` 表示流水线完成；`report.json` 中 `replay` 是回放结论，`inspections` 是本地工具目录检查，`gateway.smoke` 是正式调用记录。模拟通过、缺凭据、无证据均不能作为线上业务正确的证明。`unknown` 保留在报告中；有反例则触发修复。`deployment.json` 的 `fullyRemote:null` 不能交付。

## 安装交付包

解压下载的 `<id>.tar.gz`，或直接进入本地 `.runs/<id>/delivery/`，执行：

```sh
node install.mjs /path/to/asg-config-root /path/to/compiled-asg
```

安装脚本复用网关的 YAML 依赖和解释器。运行包按内容摘要解压到 `data/runtimes/`；用户数据在 `data/runtime-data/<id>/`，本地适配器仓库在 `data/adapter-repositories/<id>/`。适配器最终由网关放入 `data/extensions/<id>/`。纯远端包没有运行归档。更换机器需在目标机重新执行安装脚本，不能直接复制已写入绝对路径的配置。安装器遵循 ASG 的同源同版本复用规则。
