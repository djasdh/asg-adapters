# MapNetwork 适配器（mapnetwork-61145eab）

## 身份与范围

- 适配器 ID：`mapnetwork-61145eab`，仅作为 ASG 扩展包身份使用。
- 上游平台：MapNetwork，MCP 注册名 `io.github.toruproject/mapnetwork-mcp`，版本 `6.4.0`。
- 上游远程端点：`https://mapnetwork.app/mcp`。
- 本适配器只声明一个业务对象 `map`。上游的 `image` 是地图结果的组成部分，内嵌在 `map.data.image` 中，不另设独立对象；`place` 只是生成地图时的业务参数，上游没有独立的地点查询工具，因此不伪造 `place` 对象。
- 上游没有搜索工具，本扩展不声明 `search_engines`，`provides` 为空。

## 业务输入

对象地址均以 `mapnetwork-61145eab@map=` 开头，支持以下四种形式：

1. 单地点地图  
   `map=place=<encodeURIComponent(地名)>`  
   示例：`mapnetwork-61145eab@map=place=Tokyo%20Station`  
   对应上游 `generate_map`，参数 `place`。

2. 路线地图  
   `map=route=<encodeURIComponent(起点)>,<encodeURIComponent(终点)>,walking|driving`  
   示例：`mapnetwork-61145eab@map=route=Tokyo%20Station,Tokyo%20Tower,walking`  
   对应上游 `generate_route_map`，参数 `from`、`to`、`mode`。起点或终点本身含有逗号时，必须把逗号编码为 `%2C`，不能作为分隔符。

3. 多标记地图  
   `map=markers=<encodeURIComponent(标记1)>|<encodeURIComponent(标记2)>...`  
   示例：`mapnetwork-61145eab@map=markers=Tokyo%20Tower|Zojoji%20Temple`  
   对应上游 `generate_markers_map`，每个标记转换为 `{ "label": 地名 }`。标记内部若含 `|`，必须编码为 `%7C`。

4. 按任务标识续读  
   `map=dataKey=<dataKey>`  
   对应上游 `download_map`，参数 `data_key`。该形式通常由 `pending` 地图的 `links.result.ref` 提供，也可用于已知的合法 `dataKey`。

所有地名、起点、终点和标记名都按 `encodeURIComponent` 编码后放入地址；解析时再解码并校验非空。路线 `mode` 只接受 `walking` 或 `driving`。未知地址或编码错误抛出 `OBJECT_INVALID_REF`。

## 业务输出

`resolve` 返回：

```js
{
  type: 'map',
  data: {
    kind: 'place' | 'route' | 'markers' | 'dataKey',
    request: { /* 规范化后的业务请求 */ },
    status: 'ready' | 'pending',
    dataKey: '...' | null,
    image: { mimeType: 'image/png', data: '<base64>' } | null,
    urls: {
      download: '...' | null,
      editor: '...' | null,
      view3d: '...' | null
    }
  }
}
```

- `status: "ready"`：地图已生成。上游返回图像内容时，`image` 保存其 base64 数据与 MIME 类型；上游远程端只返回文本链接而不返回图像时，`image` 为 `null`，但 `urls.download`、`urls.editor`、`urls.view3d` 仍会给出可访问链接。
- `status: "pending"`：上游在单次等待预算内仍未完成。此时 `image` 为 `null`，`dataKey` 为真实任务标识，并额外返回顶层关系链接：

```js
links: {
  result: {
    ref: 'mapnetwork-61145eab@map=dataKey=<dataKey>',
    text: '地图仍在生成，继续读取该地图'
  }
}
```

  后续通过该链接继续读取即可，不需要重新提交生成请求。`pending` 状态下的 `urls` 按上游公开路径 `https://mapnetwork.app/download?dataKey=...`、`/generate?dataKey=...`、`/view3d?dataKey=...` 构造；这是根据 `server.py` 中的基础地址与回退逻辑得到的，不是伪造的任务标识。

## 上游工具与中间转换

| 业务场景 | 上游工具 | 调用参数 | 说明 |
|---|---|---|---|
| `map=place=...` | `generate_map` | `{ place }` | 生成单地点地图 |
| `map=route=...` | `generate_route_map` | `{ from, to, mode }` | 生成路线地图 |
| `map=markers=...` | `generate_markers_map` | `{ markers: [{ label }, ...] }` | 生成多标记地图 |
| 生成返回 pending | `download_map` | `{ data_key }` | 对本次生成最多追加一次等待读取 |
| `map=dataKey=...` | `download_map` | `{ data_key }` | 直接续读，不再额外追加等待 |

未绑定 `redownload_map`：本适配器的对象读取不改变已生成地图的绘制风格或格式，因此不暴露该工具。

上游响应没有 `structuredContent`，所有工具均返回 `content` 数组。适配器从 `content` 中提取：

- `type: "text"` 项：读取 `dataKey`、`Download:`、`Open in editor:`、`View 3D...:` 行，以及判断是否处于 `Map generation is still in progress (dataKey=...)` 状态。
- `type: "image"` 项：提取 `mimeType` 与 base64 `data`。

上游错误通过 `isError: true` 返回。适配器保留错误文本：包含 `Map generation failed`、`Request rejected` 或 `Download failed (404)` 时抛出 `OBJECT_NOT_FOUND`，其他上游错误抛出 `OBJECT_UPSTREAM_ERROR`；地址格式问题抛出 `OBJECT_INVALID_REF`。

## 部署

1. 将 `asg-extension.json`、`index.mjs` 与 `gateway.yaml` 放入同一扩展包目录，入口为 `index.mjs`。
2. 将 `gateway.yaml` 片段合并进网关配置。`search.sources` 中为四个私有 `adapter_only` 上游绑定，`extensions` 键必须保持为 `mapnetwork-61145eab`。
3. 网关通过 `ctx.mcp.call` 调用上述工具，适配器不直接访问网络，也不依赖会话、历史搜索或工具列表。
4. 远程 MCP 使用 HTTP 传输；若部署环境需要代理或额外请求头，应在网关传输层配置，不应写入本扩展包。

## 凭据要求

- 上游远程端点 `https://mapnetwork.app/mcp` 在公开材料中未声明认证要求，本适配器未配置任何密钥。
- `gateway.yaml` 中没有 `env:` 占位符。若实际部署端点要求认证，应通过网关的环境变量占位方式注入请求头，不要把真实凭据写入仓库或 README。

## 未实测与边界

- 本扩展包未在真实 MapNetwork 端点执行端到端调用；响应解析依据仓库中的 `server.py`、`README.md` 与 `spec/output_schema.json`。
- 上游远程 MCP 可能只返回文本链接而不返回 `ImageContent`；适配器已兼容 `image` 为 `null` 的情况，但远程端文本行的精确措辞仍需在部署环境验证。
- 上游 `generate_map`、`generate_markers_map`、`generate_route_map` 的注解为 `readOnlyHint: false`，会创建地图生成任务（本地 stdio 版还会写入 Downloads 目录）。本适配器将“物化地图对象”视为读取地图的必要步骤；若部署策略禁止任何生成类上游调用，则本适配器无法返回地图。
- 地图生成可能超过上游单次等待预算。适配器对首次生成最多追加一次 `download_map` 等待，之后返回 `pending` 地图及可继续读取的 `links.result`；调用方应跟随该链接，而不是重新提交同一生成请求。
- 地点覆盖范围以上游说明为准，仅支持日本（JP）；日本境外地点会被上游拒绝，并表现为上游错误。
