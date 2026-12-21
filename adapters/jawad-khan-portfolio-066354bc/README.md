# Jawad Khan 作品集适配器

## 上游

- 上游 MCP：`me.jawadk/portfolio`（Jawad Khan portfolio，个人作品集，只读）
- 仓库：`JKc66/JKc66.github.io`，子目录 `edge`
- MCP 地址：`https://jawadk.me/api/mcp`（Streamable HTTP）
- 数据来源：站点构建产物 `/data/catalog.json`，由 `tools/agent-tools.js` 暴露为 MCP 工具
- 上游说明：只读、公开、按 IP 限流（约每分钟 60 次）
- 适配器身份：`jawad-khan-portfolio-066354bc`；与上游平台 `me.jawadk/portfolio` 分开声明，未绑定额外平台

## 对象与能力

- `portfolio=projects`：项目集合，返回 `project=<slug>` 引用记录数组
- `profile=jawad-khan`：公开个人简介
- `project=<slug>`：单个项目详情，优先读取项目详情工具，失败时从项目列表回退定位
- 搜索：`gateway.search:jawad-khan-portfolio-066354bc`，使用上游 `search` 工具，将结果映射为 `profile` 或 `project` 引用

## 部署配置

`gateway.yaml` 将四个原生工具分别绑定为独立 MCP 源实例：

- `get_profile` → `jawadk_get_profile`
- `list_projects` → `jawadk_list_projects`
- `get_project` → `jawadk_get_project`
- `search` → `jawadk_search`

所有调用均经 `ctx.mcp.call` 访问上游，不调用任何写操作；项目列表与搜索结果的字段解析在 `index.mjs` 内完成。

## 凭据要求

无需任何凭据、API Key 或环境变量即可读取公开数据。`gateway.yaml` 中未配置认证头，也未包含任何实际凭据。

## 未实测情况

本次编写未对 `https://jawadk.me/api/mcp` 发起联网实测。提供的仓库节选没有包含 `tools/agent-tools.js` 的工具定义，因此工具名 `get_profile`、`list_projects`、`get_project`、`search` 及参数和响应字段是依据上游服务器描述与站点结构整理的；上线前应通过实际 `tools/list` 核对并同步 `gateway.yaml` 的工具名。默认情况下项目 slug 以项目列表返回值为准；若实际 slug 与 manifest 示例 `circuitvision` 不同，只需更新示例地址，解析逻辑不变。
