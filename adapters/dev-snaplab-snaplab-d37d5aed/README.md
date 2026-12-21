# SnapLab 适配器

适配器 ID：`dev-snaplab-snaplab-d37d5aed`。它只通过网关的 MCP 客户端调用上游 SnapLab MCP，不直接访问 HTTP API，也不执行写操作。

## 上游与地址

- 注册表上游：`dev.snaplab/snaplab`
- MCP 远端地址：`https://snaplab.dev/mcp`（来自注册表 `remotes`，类型为 Streamable HTTP）
- 注册表要求 `Authorization` 请求头，值为 `Bearer sk_...` 形式的 API Key
- API Key 申请页：`https://snaplab.dev/app/keys`
- 仓库：`https://github.com/siinghd/snaplab-integrations`
- 仓库 README 另列有旧地址 `https://snaplab.hsingh.app/mcp`；本适配器采用注册表中的 `snaplab.dev`，未实测两个域名的等价性。

仓库 README 列出的上游工具为 `screenshot`、`pdf`、`html_to_image`、`usage`。仓库说明称免费层为每月 100 次渲染，是否仍适用未实测。

## 对象

| 对象 | 地址形式 | 说明 |
| --- | --- | --- |
| `screenshot` | `dev-snaplab-snaplab-d37d5aed@screenshot=<encodeURIComponent(网页URL)>` | 调用上游 `screenshot`，返回网页截图结果。每次读取都会重新渲染。 |
| `pdf` | `dev-snaplab-snaplab-d37d5aed@pdf=<encodeURIComponent(网页URL)>` | 调用上游 `pdf`，返回网页 PDF 渲染结果。每次读取都会重新渲染。 |
| `image` | `dev-snaplab-snaplab-d37d5aed@image=<encodeURIComponent(HTML)>` | 调用上游 `html_to_image`，返回 HTML 渲染图片。地址可能较长，每次读取都会重新渲染。 |
| `usage` | `dev-snaplab-snaplab-d37d5aed@usage=current` | 调用上游 `usage`，读取当前账户用量或配额。 |

示例：

```text
dev-snaplab-snaplab-d37d5aed@screenshot=https%3A%2F%2Fexample.com
dev-snaplab-snaplab-d37d5aed@pdf=https%3A%2F%2Fexample.com
dev-snaplab-snaplab-d37d5aed@image=%3Ch1%3EHello%3C%2Fh1%3E
dev-snaplab-snaplab-d37d5aed@usage=current
```

`resolve` 可以冷启动读取：由地址中的编码参数直接发起对应工具调用，不依赖搜索、会话或先前渲染。截图、PDF、图片是实时渲染结果，不是上游保存的记录，因此没有历史列表、删除、更新或按 ID 查询能力。上游未提供可查证的搜索或枚举工具，所以本适配器未声明搜索能力。

返回值优先采用 MCP 的 `structuredContent`；没有时保留上游 `content`，若内容为纯文本 JSON 则解析为对象。这样既不会伪造字段，也不会丢弃图片内容。上游返回 `isError` 时转为异常；检测到 401/403 或明确的认证错误时使用 `OBJECT_AUTH_REQUIRED`，地址或编码错误使用 `OBJECT_INVALID_REF`。

## 部署

1. 将 `asg-extension.json` 作为扩展清单，入口为同目录的 `index.mjs`。
2. 部署 `gateway.yaml`，其中四个 MCP 源分别绑定上游的 `screenshot`、`pdf`、`html_to_image`、`usage`；扩展键与清单 ID 一致。
3. 设置环境变量 `SNAPLAB_API_KEY`。网关配置使用 `Authorization: "env:SNAPLAB_API_KEY"`，因此该变量必须是完整的请求头值，例如 `Bearer sk_...`，而不是只有 `sk_...` 部分。
4. `SNAPLAB_API_KEY` 未设置、已失效或无权限时，所有对象读取都会失败，并应返回 `OBJECT_AUTH_REQUIRED`；本适配器不包含任何凭据。

## 凭据与未实测项

- 上游注册表将 `Authorization` 标记为必填且机密，所有工具调用均需有效 API Key；没有凭据时无法读取 `usage` 或渲染结果。
- 本次交付未使用真实 API Key，也没有对 `https://snaplab.dev/mcp` 做在线调用验证。
- 证据只提供了远端地址、认证要求、工具名称和 REST 渲染示例，没有提供 MCP 工具的完整输入/输出 Schema。实现按最小参数调用：`screenshot` 和 `pdf` 传 `{url}`，`html_to_image` 传 `{html}`，`usage` 传 `{}`；未传递 `format`、`fullPage` 等未获证实的参数，上游默认值及其实际返回结构未实测。
- 截图、PDF、图片目标是否可访问、渲染是否成功以及具体返回的 MIME 类型或链接形式，均取决于上游实时结果。
