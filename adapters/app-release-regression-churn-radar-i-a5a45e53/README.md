# 应用发布回归与流失雷达适配器

## 上游

- 适配器 ID：`app-release-regression-churn-radar-i-a5a45e53`
- 上游服务：`io.github.tuan10208-prog/app-release-churn-radar-mcp`
- 上游仓库：`https://github.com/tuan10208-prog/app-release-churn-radar-mcp`
- 上游 MCP 地址：`https://mcp.apify.com?tools=aurelia-labs/app-release-churn-radar-mcp`
- 上游工具：`inspect_app_store_metadata`、`extract_app_reviews_and_churn_radar`

上游面向 iOS App Store 与 Google Play，提供应用商店元数据、评论抓取、投诉分类以及按应用版本比较的回归/流失雷达。

## 地址与对象

地址以 `app-release-regression-churn-radar-i-a5a45e53@` 开头，后接以下之一：

- `store=ios:<iOS数字ID>` 或 `store=android:<Google Play包名>`：读取应用商店元数据、评分与版本概况。
- `release=ios:<iOS数字ID>` 或 `release=android:<Google Play包名>`：抓取评论并启用版本回归/流失雷达。
- `review=ios:<iOS数字ID>` 或 `review=android:<Google Play包名>`：抓取应用近期评论样本，不启用雷达。

示例使用上游仓库中出现的 Spotify 标识：

- `app-release-regression-churn-radar-i-a5a45e53@store=ios:324684580`
- `app-release-regression-churn-radar-i-a5a45e53@store=android:com.spotify.music`
- `app-release-regression-churn-radar-i-a5a45e53@release=ios:324684580`
- `app-release-regression-churn-radar-i-a5a45e53@review=android:com.spotify.music`

`store` 对象关联同一应用的 `release` 与 `review` 地址；`release` 与 `review` 之间也可互相跳转。评论列表嵌在应用级结果中，本适配器不伪造单条评论 ID，也不提供单条评论的独立地址。

## 部署与凭据

- 使用 `gateway.yaml` 中的远端 Streamable HTTP 配置，直接连接 Apify 托管的 MCP。
- 需要配置环境变量 `APIFY_TOKEN`。由于网关只传递环境变量原值，该值应填写完整的 Authorization 头内容，例如 `Bearer <Apify API Token>`，不要填写裸 Token 以外的其他内容，也不要把真实凭据写入仓库。
- Apify 托管实例可能按事件计费；`release` 调用会启用评论抓取和雷达，可能产生上游费用。未配置 Token 或实例未公开授权时，需要先完成 Apify 登录/令牌配置。
- 材料未给出可直接通过 npm 启动的固定包，因此这里不配置本地 stdio 方式。

## 能力边界与未实测事项

- 不提供搜索能力：已知上游工具要求应用标识或商店地址，未提供按名称搜索应用的接口。
- 仅执行只读工具调用，不调用任何写操作。
- 固定使用 `countries: ["us"]`；`release` 使用 `maxReviewsPerApp: 200`、`includeChurnRadar: true`、`minSamplePerVersion: 30`；`review` 使用 `maxReviewsPerApp: 50`、不启用雷达。
- 上游材料只展示了部分实现和 README，未对真实 Apify 端点、令牌权限、响应字段、计费行为及不同应用的实际返回进行联调验证。适配器将上游返回的对象原样放入 `data`，不臆造字段。
- 上游错误文本会被映射为 `OBJECT_AUTH_REQUIRED`、`OBJECT_NOT_FOUND` 或 `UPSTREAM_ERROR`；如果上游错误文本与这些关键词不匹配，则归入 `UPSTREAM_ERROR`。
