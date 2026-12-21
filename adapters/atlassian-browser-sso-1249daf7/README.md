# Atlassian 浏览器 SSO 状态适配器

## 上游与能力范围

- 适配器 ID：`atlassian-browser-sso-1249daf7`。
- 上游仓库：`GeiserX/atlassian-browser-mcp`，材料给出的修订为 `3138f2e2b44fe0e37ebb36f36fa590209afce11e`。
- 上游包：PyPI `atlassian-browser-mcp`，版本 `1.5.5`；运行时通过 `uvx` 启动 `atlassian-browser-mcp`。
- 上游是对 `mcp-atlassian` 的封装，使用浏览器登录后的 Cookie 访问 Atlassian Server/Data Center，不要求 API Token。
- 当前仅适配材料中明确给出工具名和行为说明的 `atlassian_auth_status`。它用于在上游报错前判断 Jira、Confluence 哪一个服务需要重新登录。
- **未提供 Jira 问题、Confluence 页面或任何搜索工具的完整名称、参数 Schema 与响应 Schema**，因此本适配器没有猜测并接入这些接口，也没有提供搜索能力。需要查看 Issue/Page 时，应先补充上游工具清单与 Schema，再扩展适配器。

## 可解析地址

只有一种对象和一种地址：

```text
atlassian-browser-sso-1249daf7@auth=status
```

该地址调用上游工具 `atlassian_auth_status`，参数为 `{}`。返回对象的 `type` 为 `auth`，`data` 是认证状态：

- 上游返回 `structuredContent` 对象时，原样作为 `data`。
- 返回数组时，规范为 `{ "items": [...] }`。
- 返回 JSON 标量时，规范为 `{ "value": ... }`。
- 返回非 JSON 文本时，规范为 `{ "report": "..." }`。
- 空内容、空对象、工具错误或无法连接上游都会抛出错误，不会把错误当成对象返回。
- 错误信息疑似认证、Cookie 或会话问题时，错误码为 `OBJECT_AUTH_REQUIRED`；其他上游失败为 `UPSTREAM_ERROR`；地址不合法为 `OBJECT_INVALID_REF`。

## 部署

需要 Python 3.11.5 及以上、`uv`/`uvx`。首次登录还需要 Google Chrome 和图形显示环境；服务端读取 Cookie 时本身不打开浏览器窗口。网关片段使用固定版本启动：

```bash
uvx --from atlassian-browser-mcp==1.5.5 atlassian-browser-mcp
```

网关已设置 `READ_ONLY_MODE=true`，并用 `ENABLED_TOOLS=atlassian_auth_status` 只暴露认证状态工具；即使上游还包含写工具，也不会在本适配器中调用。

网关片段要求以下环境变量，值只能由部署环境提供：

- `JIRA_URL`：所用 Jira Server/Data Center 的基地址，例如 `https://jira.example.com`。只部署 Confluence 时不需要该变量。
- `CONFLUENCE_URL`：所用 Confluence Server/Data Center 的基地址，例如 `https://confluence.example.com`。只部署 Jira 时不需要该变量。
- `ATLASSIAN_STORAGE_STATE`：保存浏览器会话 Cookie 的宿主机路径，必须与登录命令使用同一路径，并放在仅部署账号可读写的目录中。

只使用一个服务时，应删除网关片段中另一个服务的环境变量映射，避免把未设置的空值传给上游。仓库中不应写入真实 URL、Cookie、浏览器配置目录或任何实际凭据。

## 凭据与登录条件

本适配器不要求 API Token，但要求部署者事先用上游自带的 `atlassian-cli` 完成一次交互式 SSO 登录。登录动作不在适配器的 `resolve` 中执行，也不在网关启动时执行。示例：

```bash
export JIRA_URL=https://jira.example.com
export CONFLUENCE_URL=https://confluence.example.com
export ATLASSIAN_STORAGE_STATE=/path/to/private/atlassian-session
uvx --from atlassian-browser-mcp==1.5.5 atlassian-cli login jira
uvx --from atlassian-browser-mcp==1.5.5 atlassian-cli login confluence
```

登录完成后，`atlassian_auth_status` 才能读取状态。Cookie 过期、缺失或 SSO 会话被撤销时，应重新执行对应服务的登录；适配器会以 `OBJECT_AUTH_REQUIRED` 提示，但不会自动打开浏览器或刷新 Cookie。

## 未实测说明

- 未在真实 Jira、Confluence 或企业 SSO 环境中运行，也没有可用凭据；登录流程、Cookie 读取和网关网络调用均未实测。
- 材料只给出 `atlassian_auth_status` 的名称和用途，没有给出其响应 Schema。适配器对对象、数组、标量和纯文本响应做了兼容包装，但真实响应字段未经验证。
- 如果固定版本中的工具名称或允许列表行为与材料说明不一致，调用会返回 `UPSTREAM_ERROR`，不会伪造认证状态。
- 该适配器不提供问题、页面、评论、项目或空间等业务对象，也不提供全文搜索；这是为了避免在缺少接口证据时猜测 `mcp-atlassian` 工具。
