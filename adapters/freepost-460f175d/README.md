# freepost-460f175d

Freepost 单源适配器，提供一个可独立寻址的业务对象 `post`。适配器为只读实现，只读取工作区中的单条帖子，不创建、校验写入、更新、排期或发布帖子。

## 上游

- 服务：Freepost（MCP 名称 `io.freepost/mcp`，版本 `0.3.1`）。
- 源码：`Youhai020616/freepost-agent`，任务材料给出的提交为 `d724bb52b8f8b268bade1dc2e8082a198fd7c65d`。
- npm 包：`freepost@0.3.1`，要求 Node.js 20 或更高版本。
- 远程 MCP 地址：`https://freepost.io/api/mcp`。
- 文档依据：仓库 README 与 `package.json`。README 明确提到 MCP 工具 `posts_validate`、`posts_create`，并给出 CLI 命令 `freepost post <post-id>` 与 `freepost posts --status draft --limit 10`。适配器按同一命名约定使用 `posts_get` 读取单条帖子；这一点属于依据命名约定的推断，详见“未实测”。

## 地址与返回

对象地址格式：

```text
freepost-460f175d@post=<post-id>
```

清单中的 `freepost-460f175d@post=YOUR_POST_ID` 只是格式示例，需要替换为工作区中的真实帖子 ID。

成功时返回：

```js
{
  type: "post",
  data: { /* 上游返回的帖子对象 */ }
}
```

适配器会从 `structuredContent` 或文本内容中解析 JSON，兼容直接返回帖子对象，以及放在 `data`、`result`、`post` 包装下的帖子对象；随后校验帖子 ID 与请求一致。当前材料没有给出可验证的帖子到其他业务对象的关系，因此不生成 `links`。

错误码：

- `OBJECT_INVALID_REF`：地址不是 `post=<帖子 ID>`，或 ID 含不允许的字符。
- `OBJECT_AUTH_REQUIRED`：缺少有效 API 密钥，或密钥没有读取帖子的权限。
- `OBJECT_NOT_FOUND`：上游明确表示帖子不存在。
- `UPSTREAM_ERROR`：上游返回其他工具错误，或网络、协议调用失败。
- `UPSTREAM_INVALID_RESPONSE`：上游响应为空、不是 JSON 对象，或缺少、返回了不匹配的帖子标识。

## 部署

将 `gateway.yaml` 合并到网关配置。它把原生工具 `posts_get` 单独绑定为实例 `freepost_post`，并只暴露给扩展 `freepost-460f175d`。启动方式为：

```sh
npx -y freepost@0.3.1 mcp
```

运行环境需要：

- Node.js 20 或更高版本；
- 网关进程环境中存在 `FREEPOST_API_KEY`，其值由部署环境注入，`gateway.yaml` 只写 `env:FREEPOST_API_KEY` 占位；
- 若使用非默认 Freepost 服务，可在部署环境中另行设置上游支持的 `FREEPOST_API_URL` 或 `FREEPOST_BASE_URL`。本片段未设置，使用上游默认地址 `https://freepost.io`。

首次执行 `npx` 需要能从 npm 下载 `freepost@0.3.1`。远程地址按仓库 README 使用 Streamable HTTP 与 OAuth，因此本适配器选择 README 明确支持工作区 API 密钥的本地 stdio 方式；未配置远程 OAuth。

未添加搜索入口：材料只展示了列表命令的 `--status`、`--limit` 参数，没有给出关键词搜索的输入或输出契约，不能据此准确声明全文搜索能力。

## 凭据要求

需要在 Freepost 的 **Settings → API keys** 创建工作区 API 密钥，并确保该密钥拥有读取帖子的权限。材料没有完整列出帖子读取权限的 scope 名称，因此部署时应以密钥创建页面的实际权限项为准。不要把真实密钥写入 `gateway.yaml`、`asg-extension.json`、`index.mjs` 或本文档。

缺少密钥、密钥失效或权限不足时，上游错误会映射为 `OBJECT_AUTH_REQUIRED`。

## 未实测

- 没有使用真实 Freepost 账号和 API 密钥调用上游，本文档与代码均未经线上实测。
- 工具名 `posts_get` 是按 README 中 `posts_validate`、`posts_create` 的命名规律及单帖读取需求推断的；材料未直接列出全部 24 个工具的名称。若实际上游工具名不同，需要同步修改 `gateway.yaml` 的 `tool` 字段。
- `posts_get` 的具体入参名和成功响应包装未在材料中给出 Schema。实现优先发送 `{ postId }`，仅在上游返回参数类错误时重试 `{ id }`，并兼容常见包装字段；真实 Schema 仍需用有效密钥验证。
- 帖子读取权限的确切 scope 名称未在材料中确认。
- 由于没有真实帖子 ID，清单示例使用占位符，不代表工作区中已存在该帖子。
