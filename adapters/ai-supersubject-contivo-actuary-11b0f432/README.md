# Contivo 精算师 ASG 适配器

适配器 ID：`ai-supersubject-contivo-actuary-11b0f432`

## 上游

- 服务：Contivo 精算师 · 保险监管制度 MCP
- 仓库：https://github.com/shaozhengkun123/insurance-actuary-mcp
- MCP 端点：`https://contivo-actuary.supersubject.ai/mcp`
- 传输方式：Streamable HTTP
- 数据范围：《精算制度汇编 5.0》的 225 份中国保险监管文件，覆盖 13 个板块。

适配器只使用上游的只读工具：`search_rules` 与 `get_rule`。未绑定任何写工具。

## 部署

1. 将本目录中的 `asg-extension.json`、`index.mjs` 与 `gateway.yaml` 配置片段部署到 ASG 扩展目录。
2. 将 `gateway.yaml` 中的 `search.sources` 与 `extensions` 合并进平台网关配置。
3. 网关为每个上游工具单独建立 MCP 实例，并将两个实例都挂到本适配器的 `mcp_sources`。

不需要安装 npm 依赖，也不需要本地进程；适配器通过网关调用远端 HTTP MCP 端点。

## 凭据要求

上游 README 声明该 MCP 端点无鉴权、只读，因此当前配置不包含任何凭据。若上游后续启用鉴权，应在网关的 `transport.headers` 中使用 `env:变量名` 方式补充，不要把实际密钥写入配置文件。

## 提供的业务对象与能力

### 文件对象 `file`

地址格式：

`ai-supersubject-contivo-actuary-11b0f432@file=<编号>`

- 编号来自上游 `search_rules` 返回或运维已知的文件编号。
- 适配器对编号做 URL 编码后拼入引用，解析时自动解码。
- `resolve` 会直接调用 `get_rule` 冷启动读取，不依赖先前的搜索、会话或工具列表。
- 读取失败会按情况返回 `OBJECT_INVALID_REF`、`OBJECT_NOT_FOUND`、`OBJECT_AUTH_REQUIRED` 或 `OBJECT_UPSTREAM_ERROR`。

### 搜索能力 `gateway.search:ai-supersubject-contivo-actuary-11b0f432`

- 输入关键词后调用上游 `search_rules`。
- 结果中的每个文件都会转换为可独立寻址的 `file` 引用。
- 搜索结果文本汇总标题、文号、效力状态、要点与关键数字；没有可识别摘要时回退为上游结果内容的单行序列化文本。
- 遵守 `options.recallLimit`，默认返回 10 条，单次最多返回 50 条。
- 上游失败或返回结构无法定位文件编号时返回 `ok: false`，不会把工具错误伪装成空结果。

## 未实测与已知假设

本次交付环境无法在线调用该 MCP 端点，以下内容未经真实调用验证：

1. `get_rule` 的输入字段名暂按 `id` 接入。若上游实际 schema 使用 `rule_id`、`编号` 等字段，需要同步修改 `index.mjs` 中的 `getFile` 调用参数。
2. `search_rules` 的输入字段名暂按 `query` 接入；若上游使用其他字段名，需要同步调整搜索调用参数。
3. 搜索响应优先读取 `structuredContent`，否则解析 `content[].text` 中的 JSON；并递归查找包含文件编号的结果数组。若上游只返回自然语言文本，当前实现无法生成可寻址引用，会按解析失败处理。
4. 清单中的示例 `file=1` 按整数编号格式给出，具体文件编号与返回字段以真实 `search_rules` 结果为准，尚未在线确认。
5. 上游 README 提示该知识库为二手排版，条款、文号、比例和日期引用前应回官方原文复核；本适配器不改变这一引用纪律。
