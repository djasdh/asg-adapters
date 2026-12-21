# Kind Reply 适配器

## 上游与地址

- 上游：Kind Reply，托管 MCP 服务，注册表标识 `com.rowhousesoftware/kind-reply`。
- 服务地址：`https://replies.rowhousesoftware.com/mcp`。
- 传输方式：远程 Streamable HTTP，无需安装本地包。
- 适配器 ID：`kind-reply-32df81dc`。

## 提供的能力

仅提供已由所给材料明确说明、且不需要推测输入参数的能力：

- `kind-reply-32df81dc@plan=status`：调用上游只读工具 `pro_status`，返回付费方案与功能状态。

`check_reply` 和 `safe_reply` 虽然出现在上游 README 中，但材料没有给出它们的输入参数 Schema；在无法确认参数名和必填项的情况下，本适配器不猜测调用方式，因此未暴露评论检查或回复生成对象。上游也没有提供可列举、可持久化寻址的评论、帖子或评论回复列表，所以未虚构此类对象，也未提供搜索能力。

## 部署

将 `gateway.yaml` 中的片段合并到现有网关配置：

- `search.sources.kind_reply_pro_status` 绑定上游 `pro_status` 工具，要求网关支持远程 Streamable HTTP 的 MCP 传输。
- `extensions.kind-reply-32df81dc.mcp_sources` 只引用上述一个来源。

## 凭据要求

按所给上游 README，服务无需登录、无需 API Key，公开可用。因此配置中没有添加认证头。若上游后续改为需要认证，读取时应返回 `OBJECT_AUTH_REQUIRED`，届时需由部署方在传输配置中补充 `env:` 占位凭据。

## 未实测说明

本适配器仅依据所给注册表信息和 README 节选编写，未在真实网关上联网实测。

- `pro_status` 的具体返回结构未在材料中给出，因此实现兼容结构化对象、JSON 文本和普通文本：结构化对象原样作为 `data`，JSON 对象解析后作为 `data`，普通文本放入 `data.text`。
- 因工具输入 Schema 未提供，未实现对 `check_reply` 和 `safe_reply` 的调用。
- 若上游调整工具名、地址或 `pro_status` 的调用约定，需要重新验证并更新适配器。
