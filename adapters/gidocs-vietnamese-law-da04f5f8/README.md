# GIDocs 越南法律适配器

## 上游信息

- 适配器 ID：`gidocs-vietnamese-law-da04f5f8`
- 上游：GIDocs — Vietnamese Law（`io.github.jerrytrans/gidocs`）
- MCP 地址：`https://gidocs.app/mcp`（Streamable HTTP）
- 上游仓库：`https://github.com/jerrytrans/gidocs-claude`
- 上游版本：`1.0.2`
- 凭据要求：无需账号、无需 API Key、无需额外请求头；GIDocs 提供公开只读数据。
- 本适配器只绑定只读工具：`tim_van_ban`、`doc_van_ban`、`doc_dieu`，不调用任何写操作。

## 对外能力

### 搜索入口

搜索入口 ID：`gateway.search:gidocs-vietnamese-law-da04f5f8`。

- 调用上游 `tim_van_ban`，按关键词或文号检索越南法律文书。
- 返回可继续寻址的 `document` 引用。
- 只使用 `ctx.mcp.call` 访问上游。
- 搜索参数和返回字段按上游实际响应适配；当前仅从结构化结果中提取带有合法文号的条目。

### 对象：`document`

- 地址：`gidocs-vietnamese-law-da04f5f8@document=<文号>`
- 示例：`gidocs-vietnamese-law-da04f5f8@document=31/2024/QH15`
- 上游工具：`doc_van_ban`
- 返回上游文书数据，包括文书信息、效力、条文列表和影响文书等；具体字段以上游响应为准。

### 对象：`article`

- 地址：`gidocs-vietnamese-law-da04f5f8@article=<文号>#<条号>`
- 示例：`gidocs-vietnamese-law-da04f5f8@article=31/2024/QH15#45`
- 上游工具：`doc_dieu`
- 返回上游原文及该条效力数据，并附带指向所属 `document` 的关联链接。
- 条号仅接受正整数。

未单独声明 `law` 类型：上游没有与 `document` 独立的法律对象；法律检索由搜索入口覆盖，避免重复或伪造对象。

## 部署

1. 将 `asg-extension.json` 与 `index.mjs` 放入 ASG 适配器目录。
2. 将 `gateway.yaml` 中的 `search.sources` 和 `extensions` 片段合并到网关配置中。
3. 确认运行环境允许访问 `https://gidocs.app/mcp`。
4. 重启网关后，使用上述地址或搜索入口访问。

`gateway.yaml` 已为每个原生工具单独绑定实例，并全部放入该扩展的 `mcp_sources`。不需要配置环境变量。

## 未实测与限制

- 当前材料只包含上游 README 的工具表和 MCP 元数据，未包含 `docs/TOOLS.md` 的完整参数 Schema 与响应样例；本实现按工具语义使用参数 `tu_khoa`、`so_hieu`、`so_dieu`，尚未在真实网关对上游进行实测。如上游实际参数名不同，应以官方 `docs/TOOLS.md` 调整。
- 搜索返回解析依赖上游结构化结果中的文号；若上游改为纯文本或字段结构变化，可能需要更新适配。
- 上游说明其效力状态可能滞后更新；文书数据仅供参考，不构成法律意见。
- 上游公开服务可能调整地址、限流策略或工具定义，部署前应实际探测可用性。
