# stock-image-0ac51117（Stock Image MCP 适配器）

## 上游与部署

- 上游 MCP：`io.github.Hasilt/images-mcp`（Stock Image MCP），版本 `0.1.6`。
- 上游仓库：<https://github.com/Hasilt/images-mcp>；PyPI 包：`stock-image-mcp`。
- 运行方式：网关通过 `uvx stock-image-mcp==0.1.6` 启动上游 stdio MCP 服务。
- `gateway.yaml` 仅绑定只读的 `search_stock_images`、`search_all_images`、`get_best_image`，并为每个原生工具单独配置一个实例。`download_image` 会写本地文件，`get_attribution` 依赖此前的搜索会话，均未适配。

## 凭据要求

- 官方提供商需要各自的 API Key：`UNSPLASH_ACCESS_KEY`、`PEXELS_API_KEY`、`PIXABAY_API_KEY`、`FREEPIK_API_KEY`、`STOCKVAULT_API_KEY`。网关配置只使用 `env:变量名` 占位，实际值由部署环境注入；未设置某个 Key 时，`search_all_images` 会跳过该提供商，直接按该提供商检索会报错。
- `burst` 按上游文档不需要 Key，但它是非官方 HTML 抓取实现，可能因页面结构、限流或网络原因返回空结果。
- 因此清单中的 `burst` 示例是无需凭据即可尝试的示例，但不保证在所有环境成功；稳定使用需要配置相应官方 Key。文件中不包含任何实际凭据。

## 对象与地址

地址均以 `stock-image-0ac51117@` 开头，查询词等参数需进行 URL 百分号编码。所有地址都能冷启动读取，不依赖先前的搜索、工具列表、会话或对话。

### `stock`：图库检索结果页

- 格式：`stock-image-0ac51117@stock=provider=<provider>&query=<关键词>[&orientation=<方向>][&per_page=<数量>][&page=<页码>]`
- `provider` 可为 `default`、`pexels`、`unsplash`、`pixabay`、`freepik`、`stockvault`、`burst` 或 `all`。省略时默认 `default`。
- `provider=all` 调用 `search_all_images`，`per_page` 默认 5，仅支持 `page=1`；其他提供商调用 `search_stock_images`，`per_page` 默认 10、上限 50，`page` 从 1 开始。
- 返回的 `data.result` 是上游原始返回：有 `structuredContent` 时直接保留对象；否则尝试解析文本内容为 JSON，解析失败则包装为 `{ "text": "..." }`。
- 示例（无需 Key，Burst 尽力而为）：
  - `stock-image-0ac51117@stock=provider=burst&query=mountains&per_page=5&page=1`
- 需要凭据的示例（`PEXELS_API_KEY`）：
  - `stock-image-0ac51117@stock=provider=pexels&query=coffee&orientation=landscape&per_page=10&page=1`
  - `stock-image-0ac51117@stock=provider=all&query=mountains&per_page=5`

### `image`：按查询定位的最佳匹配图片

- 格式：`stock-image-0ac51117@image=provider=<provider>&query=<关键词>`
- 调用 `get_best_image(query, provider)`，每次只表示该查询下的最佳匹配结果，不是任意图片 ID，也不保证不同查询之间去重。
- 示例：
  - `stock-image-0ac51117@image=provider=burst&query=mountains`（无需 Key，尽力而为）
  - `stock-image-0ac51117@image=provider=pexels&query=coffee`（需要 `PEXELS_API_KEY`）
- 读取 `image` 时附带同提供商、同查询的 `stock` 结果页链接；读取非 `all` 的 `stock` 时附带同提供商、同查询的 `image` 链接。`all` 结果页链接到默认提供商的最佳匹配图片。

## 搜索能力

适配器提供搜索（`provides: ["search"]`），引擎 ID 为 `gateway.search:stock_image_0ac51117`。搜索时调用 `search_all_images`，按 `recallLimit`（默认 5，上限 50）设置 `per_page`，返回一个 `stock` 结果页引用及原始返回文本。一次搜索只有一个结果候选，因为上游文档未提供单图响应的 Schema，适配器不会猜测字段或伪造单张图片地址。

## 未实测与限制

- 本适配器未在真实凭据或真实网络环境中实测；Burst 的可用性与返回内容尤其未验证。
- 上游未提供完整的工具响应 Schema，因此不规范化图片标题、作者、下载地址等字段，也不生成 `links.next/prev`；需要翻页时请显式修改 `stock` 地址中的 `page` 参数。
- 上游返回 `isError` 时会抛出异常：错误文本疑似认证/Key 问题时使用 `OBJECT_AUTH_REQUIRED`，其余使用 `OBJECT_UPSTREAM_ERROR`；错误判定基于文本，可能与上游具体提示存在差异。
- 仅提供只读能力，不执行下载、署名状态查询或限流状态查询。
