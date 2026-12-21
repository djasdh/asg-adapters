# AYBIZA 只读适配器

- 适配器 ID：`aybiza-75750d16`
- 上游：`https://app.aybiza.com/api/v1/mcp`（由 AYBIZA 文档给出的 MCP Key 入口）
- 身份与平台分离：`aybiza-75750d16` 是本扩展身份，AYBIZA 是上游平台；地址均以 `aybiza-75750d16@` 开头。
- 不提供写操作、删除、自动化触发或知识库读取。

## 业务输入

调用方只需给出带对象类型的地址：

| 对象 | 地址 | 含义 |
| --- | --- | --- |
| `contact` | `aybiza-75750d16@contact=<id>` | 读取一个联系人 |
| `task` | `aybiza-75750d16@task=<id>` | 读取一个任务 |
| `workspace` | `aybiza-75750d16@workspace=current` | 读取当前凭据所属工作区 |

`<id>` 为工作区中真实存在的联系人 ID 或任务 ID，只允许字母、数字以及 `.`、`_`、`:`、`-`，长度不超过 200。调用方不需要知道上游工具名或参数名。

`CONTACT_ID`、`TASK_ID` 是 manifest 中的格式示例，不代表真实记录；实际部署后应替换为工作区中的有效 ID。`workspace=current` 是可直接尝试的单例地址。

## 业务输出

`resolve` 成功时返回：

```js
{
  type: 'contact' | 'task' | 'workspace',
  data: { /* 上游返回的业务对象，保留原字段 */ }
}
```

常见错误码：

- `OBJECT_INVALID_REF`：地址格式、对象类型或对象标识无效。
- `OBJECT_AUTH_REQUIRED`：MCP Key 缺失、失效、无权限，或上游返回 401/403。
- `OBJECT_NOT_FOUND`：上游未找到记录，或返回 ID 与请求不一致。
- `OBJECT_UPSTREAM_ERROR`：上游工具报错，或响应不是可解析的结构化 JSON。
- `OBJECT_UPSTREAM_UNAVAILABLE`：无法连接上游。
- `OBJECT_ABORTED`：调用被取消。

不生成依赖搜索、会话或工具列表的引用。

## 上游工具及中间转换

依据仓库文档，对象类别包括联系人、任务和工作区；但本节选未包含 `tools/list` 结果、工具参数 Schema 和响应 Schema。因此实现采用以下最小绑定，并把绑定集中在 `index.mjs` 的 `TOOLS` 常量中：

| 业务对象 | 绑定工具 | 传给上游的参数 | 结果提取 |
| --- | --- | --- | --- |
| `contact` | `get_contact` | `{ id: <地址中的 id> }` | `structuredContent`、`contact`、`data/result/record/item` 包装中的联系人对象 |
| `task` | `get_task` | `{ id: <地址中的 id> }` | 同上，键为 `task` |
| `workspace` | `get_workspace` | 无参数 | `workspace` 或带 `id/name/slug` 的直接工作区对象 |

中间处理只做必要的解析：读取 `structuredContent`，否则解析文本内容中的 JSON；拒绝空的或非结构化响应；剥离单层业务包装；核对返回对象 ID 与请求 ID 是否一致。不会预取关联联系人、任务或后续页，也不会把工具错误文本当作对象返回。

**重要限制**：节选没有给出实际工具名与参数名，上表的 `get_contact`、`get_task`、`get_workspace` 及 `{ id }` 参数属于待核对绑定，不是已实测结论。部署前必须在有权限的工作区执行 MCP `tools/list`，核对工具名和参数；如不同，只需同步修改 `gateway.yaml` 中各 source 的 `tool` 与 `index.mjs` 的 `TOOLS`。若上游实际只提供列表工具而无单对象读取工具，则本适配器不应上线，需按真实 Schema 改为列表筛选或另定业务能力。

## 部署

1. 设置环境变量 `AYBIZA_MCP_KEY`，值为 AYBIZA 工作区中创建的、以 `aybiza-mcp_` 开头的 AI 工具密钥。密钥不要写入仓库、YAML 或日志。
2. 将 `gateway.yaml` 合并进网关配置；三个 source 均为 `adapter_only`，不直接暴露为通用工具。
3. 加载 `asg-extension.json` 与 `index.mjs`。网关根据 `extensions` 中的适配器 ID 注入私有 MCP 调用。
4. 用有效 ID 验证三个对象地址，并验证无密钥时的 `OBJECT_AUTH_REQUIRED`。

## 凭据与网络条件

- 需要可访问 `https://app.aybiza.com/api/v1/mcp` 的网络。
- 使用 AYBIZA 文档中的 MCP Key 方式，通过 `x-api-key` 请求头传递；密钥只能来自 `env:AYBIZA_MCP_KEY`。
- 仓库还给出了 OAuth 入口 `https://app.aybiza.com/mcp/connector`，但浏览器 OAuth 不能由本适配器的静态请求头配置完成，因此未采用。
- 联系人邮箱、电话可能被 AYBIZA 脱敏为占位符，这属于上游权限与隐私策略，适配器不会尝试绕过。
- 未实测：本节选没有真实密钥、工作区数据或工具 Schema。工具是否存在、参数是否接受字符串 `id`、返回是否为 JSON 包装以及真实错误文案，均需在授权环境中验证后再视为可用。
