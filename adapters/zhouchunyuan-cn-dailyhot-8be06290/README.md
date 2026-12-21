# DailyHot 中文热榜适配器

## 上游

- 项目：`zhouchunyuan-cn/dailyhot-mcp`
- 仓库：https://github.com/zhouchunyuan-cn/dailyhot-mcp
- 上游形态：Python MCP Server（stdio），同时提供 CLI 和 Python 库。
- 已知只读工具：`get_hot_list(sources=[...])`，用于按来源读取热榜或资讯列表。
- 已知来源：`zhihu`、`baidu`、`toutiao`、`bilibili`、`sspai`、`wallstreetcn`、`v2ex`、`hackernews`、`github`。

## 对象与地址

适配器 ID 为 `zhouchunyuan-cn-dailyhot-8be06290`，提供两个对象类型：

- `trend`：热榜或趋势榜，来源为 `zhihu`、`baidu`、`toutiao`、`bilibili`、`hackernews`、`github`、`v2ex`。
- `news`：最新文章或实时快讯，来源为 `sspai`、`wallstreetcn`。

地址格式为 `zhouchunyuan-cn-dailyhot-8be06290@<type>=<source>`，例如：

- `zhouchunyuan-cn-dailyhot-8be06290@trend=zhihu`
- `zhouchunyuan-cn-dailyhot-8be06290@trend=github`
- `zhouchunyuan-cn-dailyhot-8be06290@news=wallstreetcn`

每个地址通过一次 `get_hot_list({sources:[source]})` 冷启动读取，不依赖搜索、会话或历史结果。返回内容为 `{source, items}`，条目包含 `rank`、`title`、`url`、`score`。单条只是榜单行，没有独立上游查询方式，因此以内嵌数据返回，不生成不可解析的条目引用。

没有实现 `model` 类型：上游材料只证明存在热榜聚合能力，没有可独立读取的模型对象。GitHub Trending 仓库作为 `trend=github` 的条目内嵌返回，不冒充模型对象。

## 部署

网关中每个上游工具绑定一个 MCP 实例，使用 PyPI 包 `dailyhot-mcp` 的 `0.2.0` 版本及 `mcp` 可选依赖启动：

```bash
uvx --from 'dailyhot-mcp[mcp]==0.2.0' dailyhot-mcp
```

需要可用的 `uvx`、Python 3.10 或更高版本，以及访问 PyPI 和上游数据源的网络。首次启动可能下载依赖，因此网关超时设为 60 秒。无需配置环境变量或密钥。

## 凭据与限制

- 已知调用为公开热榜读取，不需要 API Key、Cookie 或登录。
- 仅调用只读工具 `get_hot_list`，不执行写操作。
- 上游未提供搜索工具，未声明搜索能力。
- 来源有效性依赖上游实现；若某个平台端点变化或返回错误，读取对应地址会失败并报告上游错误。

## 未实测情况

当前交付未在真实网络环境中启动上游 MCP，也未实际调用 `get_hot_list`。以下内容来自仓库 README 和 `pyproject.toml`，需要在部署后验证：

- PyPI 上 `dailyhot-mcp[mcp]==0.2.0` 的实际可安装性及入口命令。
- 真实 MCP 响应的结构。适配器假定热榜条目位于 `structuredContent` 或文本 JSON 中，并位于顶层或 `data` 下的 `result`、`items`、`list` 或来源名键中；若实际格式不同，需要按真实响应调整解析。
- 各来源当前是否可访问、是否出现风控或限流。
- `sspai` 最新文章与 `wallstreetcn` 快讯是否始终保持公开可读。
