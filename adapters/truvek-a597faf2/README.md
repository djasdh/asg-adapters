# Truvek 合规适配器（truvek-a597faf2）

## 上游与地址

- 上游：`io.truvek/truvek`（Truvek Comply），仓库 `https://github.com/Truckling/truvek-comply`，版本 `1.0.0`。
- 远程 MCP 地址：`https://truvek.io/mcp`，传输方式为 Streamable HTTP。
- 本适配器只读，只通过 `ctx.mcp.call` 调用上游的 `check_message` 与 `list_rules`，不调用任何写操作。
- 上游文档未提供可验证的搜索类工具，因此适配器不声明 `search` 能力。

## 对象与地址

### `email`

把一封待检查邮件作为无状态对象寻址，实际调用 `check_message`。主题和正文必须做 URL 编码。

```text
truvek-a597faf2@email=subject=<URL编码主题>&body=<URL编码正文>[&consent=express|inferred|none|unknown][&sender_identified=true|false][&jurisdiction=au|us|ca|eu|all]
```

- `subject`、`body` 必填，分别映射到上游同名参数；`channel` 固定为 `email`。
- `consent` 默认 `unknown`，`sender_identified` 默认 `false`，`jurisdiction` 默认 `all`，与上游文档一致。
- 返回上游 `check_message` 的原始结果对象，通常包含 `verdict`、`findings` 等字段。
- 示例：`truvek-a597faf2@email=subject=Summer%20sale&body=Save%2020%25%20this%20weekend.`

### `law`

按 rule ID 寻址一条法规规则。实现先调用 `list_rules`，再在返回结果中查找 `rule`、`rule_id` 或 `id` 等于该 ID 的规则对象，因此不需要猜测 `explain_rule` 的参数名。

```text
truvek-a597faf2@law=<rule_id>
```

- 示例：`truvek-a597faf2@law=unsubscribe_missing`（该 ID 来自上游 README 的 `findings` 示例）。
- 返回匹配到的单条规则对象，字段以上游为准。
- 如果上游规则列表中没有该 ID，返回 `OBJECT_NOT_FOUND`；地址格式错误返回 `OBJECT_INVALID_REF`。

## 部署

- `index.mjs` 为单文件 ESM，无第三方依赖，运行环境需支持全局 `URLSearchParams`（Node.js 18 及以上即可）。
- `gateway.yaml` 片段为两个上游工具分别建立独立的 `mcp` 源，并通过 `extensions.truvek-a597faf2.mcp_sources` 绑定；使用上游托管 HTTP 端点，无需本地安装上游包。
- 托管端点无需凭据，但上游文档说明全站按 IP 限流约每分钟 120 次请求，单请求上限 1 MB；超限或网络异常会表现为上游调用错误。

## 未实测说明

- 当前交付环境未访问网络，以上实现未对 `https://truvek.io/mcp` 做实际连通测试。
- 代码依据上游 README 编写：`check_message` 的字段名和默认值、`list_rules` 的存在及规则含 jurisdiction/severity 等字段均有文档依据；`structuredContent` 与文本 JSON 两种响应形式均已兼容。
- `list_rules` 的具体返回结构未在材料中给出，代码按常见形态递归查找规则对象；若上游实际字段或包装结构完全不同，可能需要按真实响应调整。
