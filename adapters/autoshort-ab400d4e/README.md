# autoshort-ab400d4e

AutoShort 单源适配器。只提供一个可验证的只读业务对象：`video`。

## 业务输入

已知视频 ID 时，直接使用地址：

```text
autoshort-ab400d4e@video=<videoId>
```

适配器自行解析地址并调用上游，不需要先调用其他工具、搜索或会话即可冷启动读取。

当前材料没有提供可用的真实视频 ID，因此 manifest 中的 `VIDEO_ID` 只是地址格式占位，不是伪造的业务 ID。实际使用时必须替换为 AutoShort 返回或用户已有的真实视频 ID。

## 业务输出

`resolve` 返回：

```js
{
  type: 'video',
  data: { /* AutoShort 返回的视频对象 */ }
}
```

`data` 保留上游返回的视频字段，例如 `id`、`title`、`status`、`videoUrl`、`thumbnailUrl`、`duration`、`language`、`artStyle`、`createdAt`、`updatedAt` 等；具体字段以上游实际响应为准。未知的扩展字段不会被丢弃。

读取失败时抛出错误，并尽可能携带以下错误码：

- `OBJECT_INVALID_REF`：地址不是 `video=<videoId>`。
- `OBJECT_AUTH_REQUIRED`：缺少有效 AutoShort 凭据、API Key 无效或权限不足。
- `OBJECT_NOT_FOUND`：上游明确表示视频不存在。
- `OBJECT_INVALID_RESPONSE`：上游返回内容不是预期的 JSON 对象。
- `OBJECT_UPSTREAM_ERROR`：其他上游读取错误。

## 上游工具及中间转换

仅绑定并调用只读工具：

- `autoshort_get_video`
- 上游参数：`{ "videoId": "<videoId>" }`

中间转换：

1. 校验网关传入的地址是否为 `video=<videoId>`。
2. 从地址中取出视频 ID，调用 `ctx.mcp.call('autoshort_get_video', { videoId })`。
3. 优先读取 MCP 响应的 `structuredContent`；没有时解析 `content[].text` 中的 JSON。
4. 检查 `isError` 和对象类型，然后原样返回视频对象。

`autoshort_get_video` 的用途来自材料中的生成流程说明（轮询 `autoshort_get_video` 直到 `COMPLETED` 或 `FAILED`）以及同组工具使用 `videoId` 的表单字段证据。材料节选未包含完整的 `autoshort_get_video` 输入/输出 Schema，因此该工具的完整字段和参数名仍需在真实网关上确认。

## 未实现的业务对象与搜索

- 未提供搜索能力：材料中没有可证实的视频搜索或视频列表读取工具，不能把 `autoshort_list_niches` 之类的选项枚举冒充内容搜索。
- 未声明 `image`、`product`、`subtitle` 对象：材料中没有它们各自可独立寻址、独立读取的只读工具或响应 Schema，不能从视频生成流程猜测接口或伪造引用。
- 未提供 `links`：材料未证实视频响应中哪些标识可独立解析为其他对象，因此不生成可能无法解析的引用。

## 部署与凭据

网关使用远端 Streamable HTTP MCP：

```yaml
transport:
  type: http
  url: "https://autoshort.org/api/mcp"
  headers:
    Authorization: "env:AUTOSHORT_AUTHORIZATION"
```

需要在运行网关的环境中设置：

```text
AUTOSHORT_AUTHORIZATION=Bearer <AutoShort API Key>
```

API Key 可在 https://autoshort.org/en/developers 获取。README 和配置中不包含实际凭据。

上游也支持 OAuth 登录；当前网关片段按静态环境变量请求头配置，未实现 OAuth 交互登录。未设置有效凭据时，工具调用会返回认证错误，适配器将其映射为 `OBJECT_AUTH_REQUIRED`。

## 实测情况

当前没有可用 AutoShort API Key，也没有真实视频 ID，因此未对 `https://autoshort.org/api/mcp` 的 `autoshort_get_video` 做联网实测。已实现的是基于节选材料中工具名、参数线索和 MCP 通用响应结构的只读适配；首次部署时请用真实 `videoId` 验证地址解析、错误码和返回字段。
