# Conduit Law 州伤害法律与时效评估适配器

## 身份

- 适配器 ID：`conduit-law-injury-settlement-calcul-a05ca786`
- 上游平台：Conduit Law（`law.conduit/injury-settlement-calculator`）
- 上游仓库：`premie/conduit-law-injury-calculator-mcp`
- 上游 MCP 地址：`https://conduit.law/api/mcp`
- 传输方式：Streamable HTTP，无状态 JSON-RPC 2.0
- 本适配器只读，不提供写操作。

适配器是独立封装的寻址层，不是 Conduit Law 官方平台本身。

## 对象与地址

所有地址都以适配器 ID 开头，州代码为两个英文字母，大小写均可：

| 对象类型 | 地址示例 | 调用的上游工具 | 参数 |
| --- | --- | --- | --- |
| `law` | `conduit-law-injury-settlement-calcul-a05ca786@law=CO` | `check_state_injury_laws` | `{"state":"CO"}` |
| `filing` | `conduit-law-injury-settlement-calcul-a05ca786@filing=AZ` | `assess_injury_case_eligibility` | `{"state":"AZ"}` |

- `law` 返回该州伤害相关诉讼时效、政府通知规则、比较过失规则和损害赔偿上限等公开法律信息。
- `filing` 返回该州的立案或索赔时效紧迫性评估，包括政府通知规则、比较过失影响、风险因素、证据清单和披露信息。
- `filing` 只传入州代码，不传事故类型、受伤时间等可选条件；上游文档说明这些条件为可选项。
- 上游的第三个只读工具 `estimate_injury_settlement` 未绑定，本适配器不提供赔偿金额估算对象。
- 未提供全文搜索或按伤害类型搜索的能力。
- 上游对 DC、美国领地和无法识别的州代码会报告为未覆盖；此类情况由上游结果决定，适配器不补充或推测法律内容。

## 部署

1. 将 `asg-extension.json`、`index.mjs` 和 `gateway.yaml` 放入以适配器 ID 命名的部署目录，并按平台要求加载扩展清单。
2. 将 `gateway.yaml` 中的 `sources` 合并到网关源配置，将 `extensions` 合并到扩展配置。
3. 确保运行环境可出站访问 `https://conduit.law/api/mcp`，并允许 HTTP MCP 传输。
4. 实现仅使用 Node.js 原生 ESM，无 npm 依赖，无需构建。

## 凭据要求

上游为公开只读服务，不需要登录、API Key、Cookie 或账号。配置中没有凭据占位符，也不应添加实际凭据。请求只包含州代码，不包含姓名、联系方式、地址、保单号或医疗记录等个人信息。

## 响应处理

- 优先读取上游 `structuredContent` 中的对象并原样作为 `data`。
- 没有对象型 `structuredContent` 时，尝试把文本内容解析为 JSON 对象。
- 文本不是 JSON 时，以 `{ "text": "..." }` 保留上游原始文本。
- `isError` 为真或响应为空时抛出错误，不把错误响应当作对象数据。
- 对象字段未在本适配器中重新定义，因此清单使用通用对象 Schema，不猜测上游字段名。

## 未实测说明

本适配器依据任务提供的中文说明、仓库 README 和注册清单编写，尚未针对线上端点执行实际调用验证。因此：

- 可确认上游工具名、HTTP 地址、无认证要求以及三个工具的基本用途。
- 未确认上游实际返回是 `structuredContent`、JSON 文本还是纯文本，代码对三者都做了兼容。
- 未确认各字段的精确名称、类型和枚举值，故不声明具体属性，也不接受或透传可选输入条件。
- 示例地址使用上游文档中出现的州代码 CO 和 AZ，用于展示寻址格式，不代表已完成的线上测试结果。

上游输出属于一般信息，不构成法律意见或赔偿承诺。
