# ASG Adapters

将 MCP 的信息读取能力转换为 [ASG v0.6.2](https://github.com/djasdh/agent_search_gateway/releases/tag/v0.6.2) 可用的业务对象。一个上游一个生成会话，可通过 `fetch(ref)` 直接读取。按对象报告实测结果，缺少凭据照样收录。

**[浏览适配器](catalog/README.md) · [机器目录](catalog/index.json) · [首批选材](batches/001/selection.jsonl) · [运行进度](batches/001/report.md) · [Actions](https://github.com/djasdh/asg-adapters/actions)**

仓库分发协议草案见 [ASG Adapter Repository Protocol V1（草案，尚未实现）](https://github.com/djasdh/agent_search_gateway/blob/dev/docs/adapter-repository-contract.md)。当前“直接读取”方式保持不变。

## 直接读取

把目标目录中的 `asg-extension.json` 与 `index.mjs` 放入 ASG 安装根的 `data/extensions/<adapterId>/`。将 `gateway.yaml` 的 `search.sources` 和 `extensions` 按键合并到本机配置，按适配器说明准备上游环境并重启网关。纯配置来源只需合并配置。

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
- [适配与收录](.github/workflows/batch.yml)：北京时间 2026-12-21 08:10 前禁止批量生成。08:11 起至 20:11 每两小时检查队列（GitHub 可能延迟）。按领域轮转，每轮十项，最多十并发，自动衔接下一轮。完成或已尝试失败的项目不会再生成；仅额度、认证导致未生成的项目保留待派发。手动填写 `verify_only` 可复测已收录项目，无模型调用。
- [单源提示](prompts/adapt.md) + [精简 ASG 契约](prompts/asg-contract.md)：按固定提交准备 README、依赖与接口片段。批量采用 `opencode-go/deepseek-v4.1-flash#low`，每个来源一个会话，程序装配配置、检查入口，再经 ASG 正式 HTTP Python 读取对象。没有第二轮修复或审查模型。额度检查以 OpenCode Go 的 rolling、weekly、monthly 为准，不代表按次费用上限。
- [进度明细](batches/001/progress.jsonl)：`generated` 交付、`failed` 无有效产物、`paused` 未获模型额度或授权。实测单列 `passed`、`partial`、`failed`、`untested`。配置和发现通过不算业务读取通过。仅发布固定清单中的适配文件、调用状态和用量计数，生成与验收任务没有仓库写权限。

## 运行与测试

使用 Node.js 24，`npm ci --ignore-scripts`，`npm test`，`npm run lint`。测试使用离线样本，真实上游验收由托管工作流执行。模型凭据在 Actions Secret `ASG_FACTORY_MODEL_KEY`。平台凭据按 `UPSTREAM_<适配器ID大写并将连字符换成下划线>` 单独配置为 JSON 键值映射，仅将本源引用的 `env:NAME` 注入验收。缺失时保留产物，标注未实测。

仓库使用 MIT 许可，上游各自保留原许可。官方 Registry 元数据为 CC0 1.0，第三方包及服务不随目录再许可。
