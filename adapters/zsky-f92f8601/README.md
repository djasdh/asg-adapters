# zsky-f92f8601：ZSky 能力与账户用量适配器

## 身份与范围

- 适配器 ID：`zsky-f92f8601`
- 平台身份：Model Context Protocol 注册表条目 `ai.zsky/zsky`，仓库 `zsky-ai/skills`，上游版本 `1.3.0`，证据修订 `0793017aebc2c32f1033ebcd2e3578081aaa598d`
- 上游端点：`https://mcp.zsky.ai/mcp`，Streamable HTTP
- 本适配器只暴露两个只读业务对象：`service`（连接能力说明）和 `usage`（账户用量）。不暴露生成、删除、查看结果等写入或展示工具，也不提供搜索。

## 业务输入与输出

### `service`：连接能力说明

- 业务输入：地址 `zsky-f92f8601@service=current`，无额外参数。
- 上游工具：`zsky_about`，调用参数为空对象。
- 输出：`{ type: "service", data: object }`。`data` 保留上游 `structuredContent` 对象；若上游只返回 JSON 文本，则解析为对象；若只返回普通说明文本，则返回 `{ "text": "..." }`。不编造字段名，也不补全上游未返回的内容。
- 账户要求：工具本身不读取账户数据；但托管 MCP 服务仍可能要求客户端先完成 ZSky 登录或授权，因此不能承诺完全匿名访问。
- 该对象不预取 `usage`，也不产生其他引用。

### `usage`：账户用量

- 业务输入：地址 `zsky-f92f8601@usage=current`，无额外参数。
- 上游工具：`zsky_usage`，调用参数为空对象。
- 输出：`{ type: "usage", data: object }`。解析规则与 `service` 相同，保留上游原始结构或文本，不猜测额度、套餐、价格和计费字段。
- 账户要求：必须已连接并授权一个 ZSky 账户；文档说明免费账户也可使用托管连接，具体可用能力跟随该账户在 ZSky 网站上的方案。
- 未登录、授权失效或上游明确返回鉴权错误时，抛出带 `OBJECT_AUTH_REQUIRED` 的错误；其他上游错误抛出 `OBJECT_UPSTREAM_ERROR`，地址格式错误抛出 `OBJECT_INVALID_REF`，响应无法解析时抛出 `OBJECT_INVALID_RESPONSE`。

## 必要的中间转换

1. 适配器解析业务地址 `service=current` 或 `usage=current`，并映射到固定上游工具，调用者不需要先获取内部 ID。
2. 调用 `ctx.mcp.call` 时仅传工具名和空参数对象，不进行任何写入。
3. `structuredContent` 为非数组对象时直接使用；否则读取 `content` 中的文本片段，先尝试按 JSON 对象解析，失败则包装为 `{ text }`。
4. `isError: true` 不当作业务对象，转为错误；只有鉴权特征明确的 `usage` 错误才标记为 `OBJECT_AUTH_REQUIRED`，避免把配额、策略或服务故障误报为登录问题。

## 上游证据与未实现部分

证据只给出了工具名称、用途描述和部分场景文本，没有给出完整的 JSON Schema、返回字段、分页结构或搜索接口。因此：

- 没有实现 `audio`、`chat`、`image`、`user`、`video` 对象。这些名称来自注册表元数据，不能证明上游存在对应的只读查询接口或对象结构。
- 没有实现 `job` 状态或结果对象。虽然文档提到 `zsky_check_status`、`zsky_show_result` 和 `job_id`，但节选未给出完整参数名与返回结构，不能可靠解析。
- 没有实现搜索。文档未提供任何搜索工具或候选列表接口，故 `provides` 为空，且不导出搜索运行时。
- 没有暴露 `zsky_generate_image`、`zsky_animate_image`、`zsky_assemble_video`、`zsky_delete_output` 等写入或变更操作；它们不属于只读对象读取。

## 部署

1. 将 `index.mjs`、`asg-extension.json` 放入适配器目录，并将 `gateway.yaml` 片段合并到网关配置。
2. 网关分别以两个独立的 MCP 源绑定 `zsky_about` 和 `zsky_usage`，两个源都指向 `https://mcp.zsky.ai/mcp`，超时均为 30 秒。
3. `gateway.yaml` 没有写入任何令牌或密码。ZSky 托管连接使用客户端浏览器登录与 OAuth 授权，而不是静态 API Key。实际网关必须支持 Streamable HTTP 及 OAuth 登录会话；若部署环境只支持静态请求头，不能把浏览器令牌或伪造凭据写入配置，此时 `usage` 无法可靠调用。
4. 若使用 ZSky 官方可选本地 `zsky-mcp` 包，需要其 API Key、独立安装和不同的启动方式；本包未声明该包名或版本，因此没有把未证实的本地命令写入网关片段。

## 凭据与安全

- 代码和配置中不含实际凭据，不读取环境变量，不记录或回显令牌。
- 只调用两个只读工具，不生成、不删除、不修改账户内容。
- 错误消息只转述上游文本，不主动附带请求头、Cookie 或登录链接。
- 上游返回的文本被当作数据包装，不执行其中的指令。

## 未实测情况

本交付未进行网络调用或真实账户验证，原因是没有提供可用的 ZSky 登录会话，且任务要求离线一次性生成文件。以下均未实测：

- 托管端点当前是否可达，以及网关是否已正确配置 OAuth；
- `zsky_about` 与 `zsky_usage` 的实际返回是 `structuredContent`、JSON 文本还是普通文本；
- 免费账户和付费账户调用 `zsky_usage` 时的具体字段、空值形式和错误文本；
- 网关对无静态认证头的远端 MCP 源如何处理登录挑战。

因此，`service=current` 和 `usage=current` 是依据文档确定的真实工具地址，但不代表已在当前环境成功读取。
