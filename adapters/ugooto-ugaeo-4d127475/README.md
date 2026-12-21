# ugooto-ugaeo-4d127475

## 身份与范围

- 适配器身份：`ugooto-ugaeo-4d127475`。
- 平台与上游：UGAEO（仓库 `UGooTo/UGAEO`）的 MCP Server `@ugaeo/mcp-server@2.12.0`，通过本地 Chrome 扩展桥接各内容平台。
- 本适配器只暴露可查证的业务原子能力：平台目录检索、单个平台登录状态读取、平台目录集合读取。不暴露发布、图片上传等写入能力。
- 不把上游工具逐个映射为业务对象：`sync_article`、`upload_image_file` 是写操作或本地文件操作，不对外提供；`extract_article` 依赖当前浏览器标签页，结果没有稳定可寻址引用，不能作为可冷启动的对象，因此也不对外提供。

## 业务输入与输出

### 搜索

- 引擎：`gateway.search:ugooto-ugaeo-4d127475`。
- 输入：`query`（平台名称、平台 ID、能力词或登录状态词，多个词以空格分隔）；`options.recallLimit` 为返回候选上限，未提供时默认 10，最大 50；`options.signal` 透传给上游调用。
- 输出：成功时为 `{ ok: true, latencyMs, results: [{ ref, text }] }`；失败时为 `{ ok: false, latencyMs, error: { kind: 'api', message } }`。
- `text` 为单行摘要，包含平台名称、平台 ID、登录状态和可用的用户名；候选引用统一为 `ugooto-ugaeo-4d127475@platform=<platformId>`。
- 搜索只基于 `list_platforms` 返回的平台目录做关键词匹配，实际调用上游；不伪造候选，不返回上游不存在的平台。

### 单个平台对象

- 引用格式：`ugooto-ugaeo-4d127475@platform=<platformId>`，例：`ugooto-ugaeo-4d127475@platform=zhihu`、`ugooto-ugaeo-4d127475@platform=juejin`。
- 输入：仅依赖引用中的业务平台 ID，可直接冷启动读取，不依赖之前的搜索、工具列表或会话。
- 输出：`{ type: 'platform', data: { id, name, homepage, icon, isAuthenticated, username, error, authMode, needsProbe, capabilities, ... }, links }`。
- `links.catalog` 指向平台目录集合 `ugooto-ugaeo-4d127475@platforms=all`，不预取其他对象。
- 错误：非法地址抛 `OBJECT_INVALID_REF`；平台不存在抛 `OBJECT_NOT_FOUND`；上游调用失败或返回不可解析时抛普通错误。

### 平台目录集合

- 引用格式：`ugooto-ugaeo-4d127475@platforms=all`。
- 输出：`{ type: 'collection', data: { items: [{ ref, text }], total }, links: {} }`。
- 每一项都是可直接解析到 `type: "platform"` 的引用记录。上游 `list_platforms` 一次返回完整平台列表，本适配器按契约作为一页集合返回，不生成无依据的下一页链接。
- 仅保留符合可寻址格式（小写字母、数字、连字符）的平台 ID，避免生成不可解析的引用。

## 上游工具与转换

| 上游工具 | 网关私有源 | 调用参数 | 用途与转换 |
|---|---|---|---|
| `list_platforms` | `ugaeo_list_platforms_src` | `{ forceRefresh: false }` | 读取 UGAEO 支持的平台列表及登录状态缓存。兼容数组或 `{ platforms: [] }` 包装；过滤可寻址的平台 ID；用于搜索候选、目录集合以及单平台对象的元数据补齐。 |
| `check_auth` | `ugaeo_check_auth_src` | `{ platform: <platformId> }` | 读取指定平台的登录状态。调用者直接传业务平台 ID，不需要先获取内部 ID 或拼接内部参数；将上游明确返回的 `Platform not found` 映射为 `OBJECT_NOT_FOUND`。 |
| `sync_article` | 未绑定 | - | 写操作，不对外提供。 |
| `upload_image_file` | 未绑定 | - | 写操作并访问本地文件，不对外提供。 |
| `extract_article` | 未绑定 | - | 依赖当前浏览器页面和会话，不是可冷启动的业务对象，不对外提供。 |

单个平台对象的读取由 `index.mjs` 完成同一项业务读取所需的两步调用：先用 `list_platforms` 补齐平台元信息并确认平台存在，再用 `check_auth` 取该平台的登录状态，然后合并为 `platform` 对象。集合与搜索只调用 `list_platforms`；搜索的结果摘要基于上游返回的当前缓存状态，若需要最新状态，Agent 应解析候选引用读取 `platform` 对象。

当前节选中没有公开、无凭据即可访问的动态数据接口；所有示例都要求本机已有可连接的 UGAEO 扩展桥接。示例平台 ID `zhihu`、`juejin` 来自仓库文档中的真实平台标识，但本环境未实际连接扩展验证其返回。

## 部署

1. 将本包四个文件放入扩展目录，保持 manifest 的 `id` 为 `ugooto-ugaeo-4d127475`，入口为 `index.mjs`。
2. 网关使用 `gateway.yaml` 中的两个私有 MCP 源，源名与 `index.mjs` 中的 `SOURCE_LIST`、`SOURCE_AUTH` 一致，`extensions` 键必须保持为 `ugooto-ugaeo-4d127475`。
3. 私有源通过 `npx -y -p @ugaeo/mcp-server@2.12.0 ugaeo-mcp` 启动。依据仓库 `packages/mcp-server/package.json`，包名为 `@ugaeo/mcp-server`，版本为 `2.12.0`，可执行命令名为 `ugaeo-mcp`。
4. 本机需安装并启用 UGAEO Chrome 扩展，在扩展设置中开启 MCP 连接并让扩展连接到 MCP Server 的 WebSocket 桥接端口（仓库默认 `9527`，可用 `SYNC_WS_PORT` 覆盖）。没有已连接的扩展时，上游工具会返回“Chrome Extension 未连接”错误，适配器会将其作为读取失败返回。
5. 读取单个平台登录状态通常需要用户在浏览器中完成对应平台登录；读取平台列表和目录本身不要求先登录各内容平台，但仍要求扩展桥接在线。
6. 按最小契约，每个原生工具各绑定一个独立 MCP 源，因此网关会为 `list_platforms` 和 `check_auth` 各启动一个 MCP Server 进程。需确认实际网关与扩展桥接能正确共享或接管同一桥接端口；这一点未在本环境验证。

## 凭据要求

- 本文件不包含任何实际凭据、Token、Cookie 或 API Key。
- 适配器不直接保存或读取浏览器 Cookie；平台登录态由用户本机 Chrome 扩展提供。
- 仓库的 MCP Server 文档提到 `MCP_TOKEN` 要与扩展设置一致，但本次提供的服务端节选源码没有读取该环境变量。若部署所用版本或扩展配置强制校验 MCP Token，请在网关为该 stdio 源通过 `env:UGAEO_MCP_TOKEN` 这类环境变量占位方式注入，不要写明文；本 `gateway.yaml` 片段未注入该变量，也未写入任何密钥。

## 未实测说明

- 本环境未运行网关加载器、未安装 npm 包、未连接 Chrome 扩展，也未真实调用 `list_platforms` 或 `check_auth`。
- 未实测 `@ugaeo/mcp-server@2.12.0` 在 npm 上可直接被 `npx` 拉取，以及 `ugaeo-mcp` 可执行入口的实际可用性；配置依据仓库 `package.json` 推导。
- 未实测 `check_auth` 返回字段的完整集合与 `Platform not found` 以外的错误形态；适配器已按现有证据做兼容和保守合并。
- 未实测两个私有 MCP 源进程同时连接同一 Chrome 扩展时的端口竞争或主从接管行为。
- 未实测搜索结果排序、语言处理或登录状态词匹配在真实账号下的表现；当前实现只做确定性的小写包含匹配，并返回单行候选摘要。
- 由于没有可用的无凭据公开上游，不能提供“无需安装扩展即可成功读取”的示例；`platform=zhihu` 等示例的格式真实可用，但实际可达性取决于本地扩展桥接与对应平台是否存在。
