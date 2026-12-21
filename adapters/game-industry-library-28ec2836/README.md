# Game Industry Library 适配器

适配器 ID：`game-industry-library-28ec2836`。

## 上游

- 名称：Game Industry Library
- 上游 MCP 地址：`https://gameindustrylibrary.com/api/mcp`，协议为 Streamable HTTP
- 上游注册标识：`com.gameindustrylibrary/gil`
- 上游仓库：`https://github.com/DerpBicycle/gil-mcp-bridge`，对应修订 `98ec95d4025c848451bce287875908d7521a7567`
- 本站只读访问上游，不执行写操作。

## 凭据要求

上游工具调用需要有效的 Game Industry Library **Pro** 订阅。无订阅时，上游会以错误返回，适配器将其映射为 `OBJECT_AUTH_REQUIRED`。

本适配器直接连接远端 HTTP MCP，使用请求头鉴权。部署时设置环境变量：

```text
GIL_AUTHORIZATION=Bearer <凭据>
```

`<凭据>` 可以是 GIL API Key（上游文档格式为 `gil_...`），也可以是有效的 OAuth 访问令牌。必须保留 `Bearer ` 前缀。仓库不包含任何实际凭据；`gateway.yaml` 中仅使用 `env:GIL_AUTHORIZATION` 占位。

上游文档说明 OAuth 访问令牌约一小时过期并需要刷新。若使用 OAuth，需确保由能刷新令牌的部署环境注入有效的 `GIL_AUTHORIZATION`；长期运行的简单部署更适合使用不会过期的 API Key。不要将凭据写入仓库或提交到版本库。

## 部署

1. 保持 `asg-extension.json`、`index.mjs`、`gateway.yaml` 与 README 在同一适配器目录。
2. 在网关进程环境中设置 `GIL_AUTHORIZATION`。
3. 载入 `gateway.yaml`；其中 `gil_get_document` 和 `gil_get_entity` 分别绑定上游原生工具 `get_document` 与 `get_entity`，并设为 `adapter_only`，避免原生工具直接暴露。
4. 无需安装本地 npm 包，也不需要启动 stdio 桥接进程。

## 对象与调用

- `game-industry-library-28ec2836@article=<slug>`：调用 `get_document`，参数 `{ slug }`。
- `game-industry-library-28ec2836@filing=<slug>`：调用 `get_document`，参数 `{ slug }`。
- `game-industry-library-28ec2836@game=<slug>`：调用 `get_entity`，参数 `{ slug }`。

`<slug>` 为上游文档或实体的 URL 安全标识。`examples` 和 `ref_syntax` 中的 `sample-*` 只表示地址格式，不是实际记录 ID。包含已知 slug 的引用可直接冷启动解析，不依赖先前的搜索、会话或工具列表。

适配器只返回上游工具成功读取到的对象；上游错误会抛出带 `code` 的错误，不会把工具错误包装成对象。

## 未实测与边界

本次交付没有可用的 Pro 凭据，因此**未对上游进行真实调用测试**。以下内容来自所给节选，需要在实际部署时验证：

- 节选只列出了工具名和资源 URI 模板，没有给出 `get_document`、`get_entity` 的完整输入/输出 Schema。因此 `{ slug }` 参数形状、响应包装字段（`document`、`entity`、`result`、`data`）以及 `game` 对应实体的可用性属于按现有命名和资源模板作出的实现假设。
- 401、403、429、404 等错误主要依据上游返回文本中的关键词映射；若上游使用不同措辞，可能落入 `OBJECT_UPSTREAM_ERROR`。
- 直接远端 HTTP 连接时的 API Key 或 OAuth 令牌注入方式，以及网关是否完整处理上游会话与 OAuth 刷新，尚未实测。
- 未提供免凭据可成功读取的公开动态数据示例；节选明确说明工具调用需要 Pro 订阅，因此没有可承诺的匿名可用对象。
- 节选未包含上游 `search` 工具的输入和结果 Schema，故未声明搜索能力，也未猜测搜索结果字段。
