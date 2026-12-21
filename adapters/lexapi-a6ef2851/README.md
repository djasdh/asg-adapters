# LexAPI 法律与引用适配器（lexapi-a6ef2851）

## 上游

- MCP 服务：`io.github.Lex-API/lexapi-mcp`，LexAPI 的欧盟及国家法律 MCP 服务，提供 EUR-Lex 立法、CJEU 判例、引用图谱、语义搜索等能力。
- 仓库：<https://github.com/Lex-API/lexapi-mcp>
- 托管地址：`https://mcp.lex-api.com/v1`（Streamable HTTP）
- 本地 npm 包：`@lexapi/mcp@0.5.1`

本适配器只封装其中三个只读工具：

- `lex_get_document`：按 CELEX 读取法律文档，可选读取单条条文。
- `lex_check_citation`：核查引用对应的文档、标题、链接、条文及生效状态。
- `lex_info`：读取当前账户的额度与套餐限制等信息。

未绑定写操作工具，也未封装引用提取、webhook 等写能力。

## 对象与地址

适配器 ID 为 `lexapi-a6ef2851`。网关去掉首个 `@` 前的适配器前缀后，将剩余地址交给 `resolve`。

- `lexapi-a6ef2851@law=<CELEX>` 或 `lexapi-a6ef2851@law=<CELEX>;article=<条文ID>`
  - 例：`lexapi-a6ef2851@law=32016R0679`
  - 例：`lexapi-a6ef2851@law=32016R0679;article=17`
  - 调用 `lex_get_document`，参数为 `{ celex }`，指定条文时增加 `{ articleId }`。
  - 大型法案可能先返回提纲或元数据，而非完整正文；条文读取也依赖上游实际返回内容。

- `lexapi-a6ef2851@citation=<URL编码的引用>`
  - 例：`lexapi-a6ef2851@citation=32016R0679`
  - 空格、逗号、斜杠等应做百分号编码，例如 `Regulation%20(EU)%202016%2F679%2C%20Article%2017`。
  - 调用 `lex_check_citation`，参数为 `{ citation }`。

- `lexapi-a6ef2851@api=self`
  - 调用 `lex_info`，无业务参数。
  - 内容与当前凭据对应的账户绑定，不等同于公开服务说明。

三个对象的 `data` 基本按上游返回对象原样传递，以便保留真实字段；未另行构造业务 ID 或跨对象 `links`。若上游以 JSON 文本而非 `structuredContent` 返回，适配器会解析该文本。

## 部署与凭据

`gateway.yaml` 为每个原生工具单独绑定一个 `mcp` 实例，均通过以下命令启动本地 MCP 服务：

```text
npx -y @lexapi/mcp@0.5.1
```

运行条件：

- Node.js 20 或更高版本。
- 必须提供环境变量 `LEXAPI_API_KEY`，值为 LexAPI Dashboard 生成的 API key；免费套餐可用，但调用按上游规则计入额度。
- `LEXAPI_MCP_READ_ONLY=true` 隐藏写工具；适配器本身也只调用只读工具。
- 首次运行可能需要联网下载 npm 包，网关超时设为 120 秒。

`gateway.yaml` 只使用 `env:LEXAPI_API_KEY` 占位，不包含任何真实凭据。托管版还支持在支持 OAuth 2.1 的 MCP 客户端中登录 LexAPI；本网关示例采用 npm 本地进程加 API key 的方式，未配置 OAuth。未提供密钥时，相关对象会返回 `OBJECT_AUTH_REQUIRED`，而不是虚构数据。

## 搜索与未实测说明

- `provides` 为空：未提供独立搜索入口。上游虽有检索类工具，但给定材料未包含其完整输入 Schema，因此未猜测参数或伪造搜索能力。
- 本适配器依据任务提供的 README、服务元数据及部分源码节选编写，未在当前环境联网调用或实测任何示例，也没有真实凭据。
- `lex_get_document`、`lex_check_citation` 的响应字段以及 `lex_check_citation` 的引用参数兼容范围，应以真实账号上线前验证为准；当前对象 Schema 仅约束为对象并允许附加字段，避免对未证实字段作虚假承诺。
- 上游返回工具错误时会抛出带 `OBJECT_AUTH_REQUIRED`、`OBJECT_NOT_FOUND` 或其他错误信息的异常；地址格式错误使用 `OBJECT_INVALID_REF`。
