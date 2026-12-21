# ClipLink 只读额度适配器

## 上游

- 名称：ClipLink · Douyin & WeChat Channels MP4
- 仓库：https://github.com/lingxiao10/cliplink-mcp
- 远程 MCP 地址：https://apps.xfeixie.com/cliplink/mcp
- 传输方式：Streamable HTTP
- 本次仅绑定原生工具 `get_quota`，它是文档中明确可免费调用的只读查询。

## 对象与地址

- 对象类型：`quota`
- 地址：`cliplink-douyin-wechat-channels-mp4-efba90cd@quota=current`
- 含义：查询当前调用方的实时额度，包括剩余免费试用、点数、购买是否开放及账户页地址。
- `quota=current` 是表示“当前调用方额度”的单例地址，不是上游的视频或账户 ID。匿名调用时结果随公网 IP 变化，重新读取即可获得最新状态。

## 实现与调用链

1. `resolve` 校验地址，只接受 `quota=current`。
2. 通过 `ctx.mcp.call('cliplink_get_quota_efba90cd', {})` 调用网关中的 `get_quota`。
3. 优先读取 MCP 响应的 `structuredContent`，否则把文本内容按 JSON 解析；结果必须是对象。
4. 原样返回额度对象，不猜测或重命名字段。

## 不提供的能力

- 未提供 `video`、`channel`、`audio` 对象。上游另一工具 `resolve_video` 会解析分享链接、将媒体上传到百度 BOS，并可能预留或消耗点数，不属于只读操作，因此没有绑定。
- 文档只展示“分享链接转 MP4”，没有可独立寻址的频道或音轨读取接口；音轨检测结果也只是视频解析结果的一部分，未在只读范围内。
- 没有声明搜索能力，因为上游文档只提供额度查询和视频解析，没有搜索工具。

## 部署

- 网关通过远程 HTTP 直接连接上游，不需要安装 npm 包。
- `extensions` 下的键与 manifest 的 `id` 完全一致，包含连字符，这是适配器身份本身的要求。
- 原生工具实例名为 `cliplink_get_quota_efba90cd`，与 `index.mjs` 中的调用名一致。

## 凭据要求

- 默认匿名访问，不需要 API Key；`get_quota` 免费，但匿名额度按公网 IP 和全站每日容量计算。
- 当前 `gateway.yaml` 未配置 `Authorization`，因此查询的是匿名额度。
- 如果以后需要查询已登录付费账户的额度，可按上游文档增加请求头 `Authorization: "env:CLIPLINK_API_KEY"`，密钥只放在环境变量中，不要写入仓库或对话。该配置未在本交付中启用，也不包含任何实际凭据。

## 未实测情况

本次交付没有联网调用上游，只依据所给 README 和工具列表实现。`get_quota` 的具体字段名、字段层级和错误文本格式未在材料中给出，因此适配器只验证响应是 JSON 对象并原样返回，没有伪造字段或示例数据。
