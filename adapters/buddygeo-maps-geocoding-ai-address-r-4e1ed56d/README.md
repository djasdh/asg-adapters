# BuddyGeo 地址逆地理编码适配器

## 身份与上游

- 适配器 ID：`buddygeo-maps-geocoding-ai-address-r-4e1ed56d`
- 上游平台：BuddyGeo（地址结果由其 OpenStreetMap/PostGIS 服务提供），本适配器不是 BuddyGeo 官方发布物。
- 上游 MCP：`com.buddygeo/mcp`，npm 包 `@buddygeo/mcp-server@1.3.3`，仓库 `BuddyGeo/buddygeo-mcp`，修订 `5856f1715bdc8dfa9974f384f13545cfff5c3c59`。
- 上游地址：`https://www.buddygeo.com/v1/mcp`（Streamable HTTP）。

## 已实现对象

只实现 `address` 对象：把 WGS84 经纬度交给上游 `buddygeo_reverse` 工具，反查最近的结构化街道地址。

引用格式：

```text
buddygeo-maps-geocoding-ai-address-r-4e1ed56d@address=<lat>,<lon>
```

格式示例：

```text
buddygeo-maps-geocoding-ai-address-r-4e1ed56d@address=40.7128,-74.0060
```

实现会校验纬度在 `[-90, 90]`、经度在 `[-180, 180]` 内，去掉首尾空格以外的任何改写都不做；解析成功后返回 `{ type: "address", data }`，其中 `data` 是上游返回的非空地址对象，不伪造字段，也不添加没有依据的 `links`。

以下能力未实现：

- `map`、`place`、`route` 对象：节选材料没有给出对应工具（路线、等时圈、附近地点等）的输入 Schema，无法确认参数名和结构。
- 搜索：节选材料没有给出 `buddygeo_geocode` 的查询参数名、结果结构和分页方式，因此不声明 `search`，也不猜测查询字段。

示例坐标只用于说明引用格式，不保证线上一定返回地址；可用性取决于上游数据。

## 部署

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 放入网关会加载的适配器目录。
2. 在网关进程环境中设置 `BUDDYGEO_API_KEY`。
3. `gateway.yaml` 只绑定原生工具 `buddygeo_reverse`，通过远端 HTTP 访问上游，并在请求头中携带 `X-API-Key: env:BUDDYGEO_API_KEY`。
4. 启动或重载网关。

本次没有绑定本地 `npx` 方式；上游同时提供 `@buddygeo/mcp-server@1.3.3`，但当前配置使用远端地址，不需要安装 Node.js 包。若改用本地 stdio，需要自行按上游要求增加对应的 `npx` 源并设置 `BUDDYGEO_API_KEY` 环境变量。

## 凭据要求

- `BUDDYGEO_API_KEY` 是必需的 BuddyGeo 工作区 API Key，可在 `https://www.buddygeo.com/dashboard/keys` 创建。
- 上游交互式客户端支持 OAuth 2.1，但本网关配置使用静态 `X-API-Key` 请求头，不走 OAuth；因此没有该 Key 时无法保证调用成功。
- 不要把真实 Key 写入 `gateway.yaml`、README 或代码仓库；只使用 `env:BUDDYGEO_API_KEY` 占位。
- 上游文档说明免费额度为每月 2,500 个空间积分和 250 次 AI 操作，逆地理编码可能消耗空间积分，具体计费以 BuddyGeo 为准。
- 没有找到无需凭据即可成功读取的公开示例，因此 `address` 示例在缺少有效 Key 时可能返回 `OBJECT_AUTH_REQUIRED`。

## 错误行为

- `OBJECT_INVALID_REF`：地址不是 `address=<lat>,<lon>`，或经纬度不是有限数值、超出范围。
- `OBJECT_REQUEST_ABORTED`：调用前已收到取消信号。
- `OBJECT_AUTH_REQUIRED`：上游工具错误文本表明鉴权失败、Key 缺失或无权限。
- `OBJECT_NOT_FOUND`：上游错误文本表明未找到，或返回空数组、空对象、空 `results`。
- `OBJECT_UPSTREAM_ERROR`：其他上游工具错误。
- `OBJECT_INVALID_RESPONSE`：上游没有返回可用数据，或文本内容不是有效 JSON，或返回了非对象的地址结构。

传输层异常（例如网络失败）会直接向调用方抛出。

## 只读与调用范围

适配器只调用上游只读工具 `buddygeo_reverse`，不调用任何写操作；所有上游访问都通过 `ctx.mcp.call` 完成。

## 未实测情况

编写本适配器时没有可用的 `BUDDYGEO_API_KEY`，未向线上 BuddyGeo 发起真实调用，也没有验证账户额度、限流或网络连通性。实现依据仅为任务提供的 README、`server.json` 和 `package.json` 节选：

- 已确认工具名为 `buddygeo_reverse`，参数名为 `lat`、`lon`，但节选没有给出该工具的完整响应 Schema。
- 实现假设上游返回非空 JSON 对象，或返回文本形式的 JSON，或返回带非空 `results` 的包装对象；若上游实际返回数组、其他包装字段或不同的错误结构，需要按真实响应调整。
- 鉴权和未找到的错误分类基于上游错误文本中的关键词，不是上游正式错误码。
