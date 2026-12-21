# Truvana Tech 卡费与 POS 法规适配器

## 上游服务

- 名称：Truvana Tech Card Processing and POS Database
- MCP 地址：`https://truvanatech.com/mcp`
- 传输方式：Streamable HTTP
- 提供方：Truvana Tech
- 凭据：公开服务，不需要登录、API Key 或额外请求头。
- 上游仓库：`https://github.com/YangzhenRuan/truvana-tech-mcp`

README 说明该服务覆盖美国 50 个州及华盛顿特区的信用卡附加费、现金折扣法规，并提供费率和 POS 相关工具。

## 已适配对象

本适配器只声明 `law` 对象，用于按州读取附加费与现金折扣法规摘要。

地址格式：

```text
truvana-tech-card-processing-and-pos-b4be506c@law=<州名或缩写>
```

可用示例：

```text
truvana-tech-card-processing-and-pos-b4be506c@law=Maryland
truvana-tech-card-processing-and-pos-b4be506c@law=New_York
truvana-tech-card-processing-and-pos-b4be506c@law=DC
```

州名不区分大小写，多词州名可写成下划线、连字符或空格。也支持美国邮政两位缩写、带点的缩写，例如 `MD`、`NY`、`D.C.`。适配器会把输入转换为标准州名，再调用上游 `card_surcharge_rules`：

```json
{"state":"Maryland"}
```

这个请求参数格式来自上游 README 中公开的 `curl` 示例。

返回数据的处理方式：

- 上游返回 `structuredContent` 时，直接作为对象数据返回。
- 上游返回 JSON 文本时，解析后返回；对象原样返回，数组包装为 `{ "state": "...", "items": [...] }`。
- 上游返回普通文本时，包装为 `{ "state": "...", "content": "..." }`。
- 上游返回空内容、调用失败或工具标记 `isError` 时，适配器抛出错误，不会伪造法规内容。

示例中的 `Maryland` 是已知可调用的公开查询；适配器不内嵌法规数据，每次解析地址都会实时读取上游。

## 未适配的上游能力

材料只给出了各工具的名称和用途，没有给出以下工具的实际输入 Schema，因此没有凭猜测绑定：

- `about_site`
- `search_site`
- `read_page`
- `card_fee_calculator`
- `card_price_sign_check`
- `contract_exit_cost`
- `delivery_commission_calculator`
- `ask_expert`

其中 `ask_expert` 会提交用户信息并触发人工回复，不属于只读数据读取，因此明确不调用。由于 `search_site` 和 `read_page` 的输入字段未在材料中确认，本适配器不提供搜索能力，也不声明 `provides: ["search"]`。

## 部署

1. 将 `asg-extension.json` 与 `index.mjs` 放入适配器目录。
2. 将 `gateway.yaml` 中 `search.sources.truvana_card_surcharge_rules` 与 `extensions` 片段合并到网关配置。
3. 运行环境需要支持 JavaScript ESM，且网关进程能够通过 HTTPS 访问 `https://truvanatech.com/mcp`。
4. 适配器无第三方依赖，无构建步骤，无需配置环境变量或密钥。

`gateway.yaml` 中 `adapter_only: true` 表示该工具实例仅服务于本适配器，不作为公共搜索源暴露。

## 未实测说明

本次交付没有对 `https://truvanatech.com/mcp` 发起实际网络请求，因此上游当前的响应结构和文本格式未经现场验证。请求字段 `state` 有上游 README 的 `curl` 示例作为依据，但响应是 `structuredContent`、JSON 文本还是普通文本，材料未说明。

代码对这三种响应形式都做了保守处理；如果上游返回空内容或改变字段名导致调用失败，适配器会显式报错，而不是返回推测数据。上线后建议用 `law=Maryland` 做一次冒烟测试。
