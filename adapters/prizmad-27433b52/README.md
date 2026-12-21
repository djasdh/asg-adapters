# Prizmad 适配器（prizmad-27433b52）

## 上游

- 服务：Prizmad（`com.prizmad/mcp-server`，仓库 `prizmad/Prizmad-MCP-server`）
- 远端地址：`https://prizmad.com/api/mcp`（streamable HTTP）
- npm 包：`@prizmad/mcp-server@2.0.3`
- 上游说明：从商品 URL 生成 AI UGC 视频广告；提供模板、头像、视频状态、下载地址等 MCP 工具。

## 已适配对象

### 头像 `prizmad-27433b52@avatar=<index>`

- 调用上游只读工具 `list_avatars`。
- 公开示例：`prizmad-27433b52@avatar=0`，索引为零基，取头像列表中的第 1 项；该工具在文档中标注为无需认证。
- 远程未携带凭据时只应调用该公开读取能力；如账户开启强制认证，则需要部署侧为远端来源补充认证配置。
- 索引依赖上游头像列表的当前顺序，上游调整列表后可能变化。
- 返回值为上游返回的原始头像对象，适配器不猜测或改写其字段。

### 视频 `prizmad-27433b52@video=<id>`

- 调用上游只读工具 `get_video_status`，参数 `videoId` 取自 ref 中的 `<id>`。
- 需要有效的 `PRIZMAD_API_KEY`。适配器不提供不带凭据的视频读取。
- 示例 `prizmad-27433b52@video=YOUR_VIDEO_ID` 仅表示地址格式，必须替换为真实的 `videoId`；不伪造示例视频 ID。
- 返回视频状态对象，并移除原始存储字段 `videoUrl`、`thumbnailUrl`；其余业务字段原样返回。
- 未调用 `create_video`、`create_video_batch`、`upload_image` 等写操作。

## 未适配内容

- `product`：上游文档中的只读工具仅覆盖头像、模板、当前账户视频和视频状态，未提供可按商品 ID 或 URL 独立读取的商品对象。商品 URL 是 `create_video` 的写入输入，因此未将其包装成只读对象。
- `list_templates`、`recommend_template` 未被声明为独立对象；前者是模板目录，后者是根据意图给出的模板推荐，均不属于本任务业务对象。
- 未提供搜索能力：上游没有可查证的搜索工具，`list_avatars` 只是列表读取，因此未声明搜索提供方或搜索入口。
- 未适配 `list_my_videos`、`get_download_url`：视频状态可通过已知 `videoId` 冷启动读取；视频列表和下载地址无需重复包装为对象。

## 部署与凭据

- `gateway.yaml` 中 `prizmad_27433b52_list_avatars` 使用远端 HTTP，地址为 `https://prizmad.com/api/mcp`。
- `prizmad_27433b52_get_video_status` 使用 stdio 启动 `@prizmad/mcp-server@2.0.3`，需要环境变量 `PRIZMAD_API_KEY`；API Key 可在 `https://prizmad.com/api-keys` 获取，且写入视频通常还需要 Pro 订阅与足够 token。
- YAML 中只使用 `env:PRIZMAD_API_KEY` 占位，不包含实际凭据。
- 如果改用远端 HTTP 承载需要认证的视频状态读取，应在部署侧提供等价于 `Authorization: Bearer <API_KEY>` 的认证配置；本次未启用 OAuth 交互式流程。
- 适配器只做只读调用；`create_video` 等生成类写入不在本适配器范围内。

## 验证情况

- 本文档与实现基于所给公开元数据、README、npm 包版本和部分 `src/index.ts` 证据编写。
- 当前环境未执行上游联网实测，未验证头像列表的具体响应字段结构、远端是否对所有部署免认证开放 `list_avatars`、以及真实视频 ID 的读取结果。
- 实现采用容错解析：优先使用 `structuredContent`，否则解析文本内容中的 JSON，并在常见数组字段中查找头像列表；若上游实际返回结构超出这些形态，会返回 `UPSTREAM_ERROR` 而不是伪造数据。
- 未实测的认证失败或不存在错误会按上游错误文本映射为 `OBJECT_AUTH_REQUIRED`、`OBJECT_NOT_FOUND` 或 `UPSTREAM_ERROR`。
