# Superbay ASG 适配器

## 上游

- 服务：Superbay
- MCP 地址：`https://superbay.ai/mcp`
- 上游仓库：`leadbay/superbay-plugin`
- 适配器 ID：`superbay-5d308aab`

上游插件说明中另出现了 `https://superbay.ai/claude`，而注册表给出的远程地址是 `https://superbay.ai/mcp`。本适配器配置文件使用注册表地址 `/mcp`，未实测两个地址的差异。

## 对象与定位方式

- `superbay-5d308aab@answer=me`：调用 `me`，返回“AI 眼中的我”回答。按上游文档，这个问题可未登录使用；登录后信息可能更完整。
- `superbay-5d308aab@chat=<序号>`：调用 `my_messages`，返回列表中的第 `<序号>` 项，序号从 1 开始。
- `superbay-5d308aab@group=<序号>`：调用 `my_groups`，返回列表中的第 `<序号>` 项，序号从 1 开始。

聊天与群组地址使用当前列表位置，而不是上游业务 ID。这样可避免猜测未公开的字段名，但列表增删或顺序变化后，同一序号可能对应另一个对象。需要登录且列表非空时，`chat=1`、`group=1` 才是可成功读取的示例。

适配器只调用只读工具 `me`、`my_messages`、`my_groups`，不调用发送、编辑、标记、更新或贡献类工具。

## 部署

将 `gateway.yaml` 合并到 ASG 网关配置，保留 `superbay-5d308aab` 扩展键和三个 `mcp_sources` 绑定。`asg-extension.json` 与 `index.mjs` 放在同一插件目录。上游走远端 Streamable HTTP，不需要 `npx` 或本地进程。

## 凭据要求

配置中没有写入任何凭据，也没有虚构 API Key 或请求头。上游未提供静态密钥文档；聊天与群组读取需要用户通过 Superbay 账号完成登录授权。授权未完成或过期时，适配器会将包含登录、连接、认证等信息的工具错误转换为 `OBJECT_AUTH_REQUIRED`。

`answer=me` 可能无需登录即可读取公开部分，但登录后的完整内容仍取决于上游授权状态。

## 未实测情况

- 未使用真实账号调用 `https://superbay.ai/mcp`，因此未验证 OAuth/连接器授权、实际响应字段和返回结构。
- 上游公开说明未给出 `my_messages`、`my_groups` 的完整输出 Schema；实现仅从响应对象中查找列表数组，并按位置取项。
- 未验证 `/mcp` 与插件文档所述 `/claude` 是否等价。
- 聊天对象之间没有建立可解析的业务链接，因为现有材料不足以确认稳定的聊天、群组关联字段。
