# Amazon Agent Iris 适配器说明

## 上游与地址

- 上游项目：`KuudoAI/amazon-agent-iris-mcp`（Amazon listing image and video MCP server，Amazon Agent Iris）。
- 托管 MCP 地址：`https://iris.kuudo.com/mcp`。
- 私有部署：使用 Kuudo 控制台提供的 `https://<your-host>/mcp`，并携带 `Authorization: Bearer <Kuudo API key>`。
- 仓库中的 Docker 镜像只是目录型桩，任何工具调用都会返回错误，不能作为真实数据源。

## 当前可提供的能力

本适配器只暴露一个只读对象 `guide=workflow`，调用上游已确认存在的只读工具 `start_here`，返回工作流说明文本：

`amazon-listing-image-and-video-amazo-ec8b8406@guide=workflow`

节选材料没有给出任何可按 ID 读取 listing、图片、视频、商品或评论的只读工具及其参数 Schema。`generate_image` 等生成类工具属于写操作，按要求不绑定、不调用。因此本适配器没有伪造这些对象，也没有提供搜索能力；若后续确认上游存在对应只读工具，可再补充对象映射。

## 部署

本适配器使用远端 Streamable HTTP MCP，不依赖本地 npm 包或 Docker。将 `gateway.yaml` 中的 `iris_start_here` 绑定到网关对应插件的 `mcp_sources` 即可。若使用私有部署，请把 `url` 改为实际的 `https://<your-host>/mcp`。

## 凭据要求

- 网关通过环境变量 `KUUDO_IRIS_AUTHORIZATION` 读取完整请求头值，需要设置为 `Bearer <令牌>`；不要在仓库或配置中写入真实令牌。
- 托管地址 `https://iris.kuudo.com/mcp` 的官方接入说明使用浏览器 OAuth 登录；静态 `Authorization` 环境变量方式适用于文档给出的私有部署 Bearer 方案。若使用托管地址，需要网关或客户端支持对应的 OAuth 流程，不能假定单个 API Key 环境变量即可完成授权。
- 未获授权时，对象解析会返回 `OBJECT_AUTH_REQUIRED`；其他上游错误返回 `OBJECT_UNAVAILABLE` 或 `OBJECT_INVALID_RESPONSE`。

## 未实测情况

- 未连接真实上游进行网络实测；`start_here` 的返回内容按 MCP 常见文本/结构化内容格式做兼容提取。
- 未验证托管 OAuth 与当前网关静态请求头配置能否直接配合。
- 材料只节选了两个工具的说明，其他工具的名称与 Schema 未知，因此未接入生成、视频预检、上传、任务跟踪等能力。
