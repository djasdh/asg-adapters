# Cozu 免费 3D 模型适配器

适配器 ID：`cozu-free-3d-models-2f717dde`

## 上游与地址

- 上游：Cozu（`xyz.cozu/cozu`），仓库 `y0av/cozu`，版本 `1.0.0`。
- MCP 地址：`https://cozu.xyz/mcp`，Streamable HTTP，无状态服务。
- 上游提供免费、可用于游戏的 3D 模型（GLB、OBJ），许可证为 CC BY 4.0，模型记录内含署名文本。
- 凭据：不需要账号、API Key 或额外请求头。

## 对象与能力

本适配器只声明证据能够确认的 `model` 对象，不声明 `game`、`subtitle` 等未在 Cozu 上游找到对应工具的对象。

- 引用格式：`cozu-free-3d-models-2f717dde@model=<id>`
- 示例：`cozu-free-3d-models-2f717dde@model=ravenhall-tractor`（取自上游工具文档中的模型 ID 示例）
- 读取：通过 `cozu_get_asset` 绑定原生工具 `get_asset`，返回该模型的完整记录，包括文件、下载地址、大小、SHA-256、统计信息、预览与署名文本。
- 搜索：搜索能力由适配器内的 `gateway.search:cozu-free-3d-models-2f717dde` 引擎提供，通过 `cozu_search_assets` 绑定原生工具 `search_assets`。搜索会对关键词进行校验并限制 1 到 50 条结果，返回可解析的 `model` 引用。
- 每条搜索结果的 `text` 会压成单行，包含标题、摘要、分类、格式与页面地址。
- 未绑定 `list_categories` 与 `get_attribution`：当前对象读取和搜索不需要它们，模型记录中已包含署名文本。

## 部署

将四个文件放入扩展目录，注册 `asg-extension.json`，并把 `gateway.yaml` 中的 `search.sources` 与 `extensions` 片段合并到现有网关配置。运行环境需要能够通过 HTTPS 访问 `https://cozu.xyz/mcp`，不需要为上游配置环境变量。

## 凭据要求

上游是公开只读服务，无需任何实际凭据，也不需要在网关中设置 `env:` 占位符。

## 未实测与边界说明

- 本次交付未实时调用上游接口，解析逻辑依据提供的函数源码节选与工具 Schema 编写。
- 上游 MCP 以 `content[0].text` 返回 JSON 文本；实现同时兼容 `structuredContent` 对象。
- `get_asset` 未找到模型时，上游会返回 `isError`，错误文本以 `No model` 开头；实现据此映射为 `OBJECT_NOT_FOUND`。如果上游修改该文案，此类情况会退化为通用读取错误。
- 搜索只传关键词与数量限制，没有猜测或使用未在证据中确认的分类、格式筛选参数。
- 返回的下载地址保持上游记录中的形式；适配器本身不执行下载，也不调用任何写操作。使用模型时应遵循记录中的 CC BY 4.0 署名要求。
