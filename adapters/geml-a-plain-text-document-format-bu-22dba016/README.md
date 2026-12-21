# GEML 文档章节适配器

- **适配器 ID**：`geml-a-plain-text-document-format-bu-22dba016`
- **上游**：`io.github.geml-spec/geml`，npm 包 `@geml/geml@1.14.1`，仓库 `https://github.com/geml-spec/geml`
- **上游地址**：`https://geml-mcp.supermarket.workers.dev/mcp`（Streamable HTTP）
- **平台身份**：上游文档说明其服务面向 GitHub 上的 GEML/Markdown 工作区；平台身份与适配器 ID 分开，不把 GitHub 当作本适配器的命名空间。

## 能力

适配器提供两个只读对象：

- `geml@document=<相对路径>#<章节地址>`：读取单个章节或块，例如 `geml@document=README.md#key-features`。响应附带指向所属文件的 `file` 关联。
- `geml@file=<相对路径>`：读取文件级章节清单，例如 `geml@file=README.md`。

搜索入口 `gateway.search:geml` 通过上游查找章节，返回可直接 `resolve` 的 `geml@document=...` 引用。未把目录或实体“地点”声明为对象，因为现有材料没有给出可独立寻址的地点数据。

## 部署与绑定

网关片段使用远端 HTTP 传输，为 `geml_list`、`geml_get`、`geml_find` 各建立一个独立上游绑定，并由适配器 entry 调用。工具名按上游文档中的标准动词 `list`、`find`、`get` 采用 `geml_` 前缀绑定；参数使用 `path`、`address`、`query`。

如需在本地部署上游，可改用 stdio，并显式指定允许访问的绝对目录：

```yaml
transport:
  type: stdio
  command: npx
  args: ["-y", "-p", "@geml/geml@1.14.1", "geml", "mcp", "--root", "/absolute/path/to/docs"]
```

本地方式下，`--root` 决定哪些文件可见；远端方式下，可见文件范围由远端部署决定。

## 凭据要求

现有上游材料未声明远端需要认证，因此配置不设置认证头，也没有任何实际密钥。若目标部署改为要求认证，应在网关中用 `headers: {Authorization: "env:对应环境变量名"}` 注入；适配器本身不保存凭据。工作区文件是否可读仍取决于上游授权和 `--root` 限制。

## 未实测说明

本次仅根据给定的注册表元数据、仓库 README 节选和包信息生成适配器，未连接远端或本地 MCP 做端到端实测。因此：

- 远端是否允许匿名连接、是否真的暴露 `geml_list`、`geml_get`、`geml_find` 三个工具及其精确参数 Schema，需要联网验证；若远端工具名或字段不同，应据实际 `tools/list` 调整网关绑定和 `callTool` 参数。
- 示例 `README.md` 及 `#key-features` 来自上游公开 README；远端工作区是否包含同名根文件、该章节能否成功读取尚未验证。
- 搜索结果的字段归一化覆盖常见的路径、章节地址与摘要字段；实际返回结构需用真实查询核验。
- 适配器只绑定并调用读取型工具，不调用 `set`、`replace`、`history save` 等写操作。
