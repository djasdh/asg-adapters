# HaryAI 单源适配器（haryai-029c5200）

## 上游与地址

- 上游：HaryAI MCP，注册表标识 `com.haryai/mcp`，仓库 `haryai-com/mcp`，版本 `1.0.0`。
- MCP 地址：`https://haryai.com/api/mcp`。
- 传输方式：Streamable HTTP。
- 鉴权方式：OAuth 2.1，使用 HaryAI 账号登录并授权。本适配器不实现交互式 OAuth 登录，只通过网关的 `Authorization` 请求头转发已获取的 Bearer access token。

## 已实现对象

### `price`

- 地址格式：`haryai-029c5200@price=<模型名称或ID>`，键需进行 URL 编码。
- 示例：`haryai-029c5200@price=Seedance%202.5`。
- 调用链：调用只读工具 `list_models`，在上游返回的模型列表中匹配模型名称、标题、ID 或 slug，并原样返回该模型记录。模型记录包含上游提供的规格、适用场景及价格信息；字段结构以上游实际响应为准。
- 分页：上游 README 未说明 `list_models` 存在分页，因此未实现翻页链接。

### `video`

- 地址格式：`haryai-029c5200@video=<视频ID>`，ID 需进行 URL 编码。
- 示例：`haryai-029c5200@video=<video-id>`。
- 示例中的 `<video-id>` 是占位符，不是真实视频 ID；视频 ID 来自当前 HaryAI 账号下的视频任务，适配器无法在账号之外预知或提供真实 ID。请由调用方替换为实际 ID。
- 调用链：调用只读工具 `get_video`，返回上游给出的视频状态；任务完成后，响应中包含视频文件链接。适配器原样返回上游响应。

### `image` 未实现的原因

上游只提供 `create_image`，该工具会创建图像并扣减账号余额，属于写操作；README 中没有 `get_image`、`list_images` 等按 ID 读取已有图像的工具。为保持只读且不产生费用，本适配器不提供 `image` 对象。

### `quote` 未实现的原因

`quote` 是免费只读工具，但所给材料没有说明它的请求参数 Schema。为避免猜测上游接口，本适配器不暴露报价计算对象；可先用 `price` 对象读取 `list_models` 返回的模型价格信息。

## 凭据要求

- 所有已实现能力都依赖 HaryAI 账号的 OAuth 2.1 授权，没有无凭据即可读取的公开数据示例。
- 网关配置使用环境变量 `HARYAI_MCP_AUTHORIZATION`，其值应为 `Bearer <access_token>`。本仓库不包含任何实际令牌、账号或密钥。
- access token 需由支持 OAuth 2.1 的 MCP 客户端完成 HaryAI 登录授权后获得，再注入上述环境变量。

## 部署

1. 将 `asg-extension.json` 与 `index.mjs` 放入 ASG 扩展目录。
2. 将 `gateway.yaml` 中的 `search.sources` 和 `extensions` 片段合并进网关配置，保留配置中的其他条目。
3. 设置环境变量 `HARYAI_MCP_AUTHORIZATION` 为有效的 HaryAI Bearer token，然后重启或重载网关。
4. 通过 `haryai-029c5200@price=...` 或 `haryai-029c5200@video=...` 解析对象；无需先调用搜索或列出工具。

## 未实测情况与注意事项

- 当前环境没有 HaryAI 账号和 access token，也未联网调用上游，全部能力均未经过真实联调。上游 README 说明所有工具都需要登录授权，因此没有可提供的无凭据成功示例。
- 所给材料只包含 README 和注册表元数据，没有 `list_models` 与 `get_video` 的完整工具 Schema。`price` 的解析假设模型列表为数组，或位于 `models`、`items`、`results`、`data` 字段下；若上游实际结构不同，需要据此调整 `findModels`。
- `get_video` 的参数名未在材料中明示。实现先传 `video_id`，仅在收到参数缺失或类型错误时改用 `id` 重试；若上游使用其他参数名或严格校验，需联调修正。
- 仅调用只读工具 `list_models` 与 `get_video`；不会调用 `create_image`、`create_video`、`upload_reference`、`top_up` 或其他写操作。
- 上游错误会按信息内容映射为 `OBJECT_AUTH_REQUIRED`、`OBJECT_NOT_FOUND` 或 `OBJECT_UPSTREAM_ERROR`；地址格式错误使用 `OBJECT_INVALID_REF`。
