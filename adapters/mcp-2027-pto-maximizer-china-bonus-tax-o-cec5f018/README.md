# 2027 PTO Maximizer 字幕信息适配器

## 定位

本适配器只对外暴露业务对象 `subtitle`，用于读取上游 2027 PTO Maximizer MCP 服务提供的字幕/副标题信息。`provides` 为空数组，不提供搜索能力，不把上游工具逐个包装成业务能力。

## 业务输入

入口为 `index.mjs` 导出的：

```js
resolve(address, options, ctx)
```

- `address`：对象引用，格式为 `mcp-2027-pto-maximizer-china-bonus-tax-o-cec5f018@subtitle=<id>`。
- 当前支持的单例标识：`default`，即 `mcp-2027-pto-maximizer-china-bonus-tax-o-cec5f018@subtitle=default`。
- 其他标识返回 `OBJECT_NOT_FOUND`；地址格式无效返回 `OBJECT_INVALID_REF`。
- 可冷启动读取，不需要先调用搜索、工具列表或依赖历史会话。
- `options` 中的 `signal`、`version` 当前不参与上游调用；`ctx` 只需提供 `mcp.call`。

## 业务输出

成功时返回：

```js
{
  type: "subtitle",
  data: { /* 上游 subtitle 对象数据 */ }
}
```

`data` 按上游响应归一化：

- 若上游返回 `structuredContent` 对象，直接作为 `data`。
- 若 `structuredContent` 为数组，归一化为 `{ items: [...] }`。
- 若只有文本内容，优先按 JSON 解析；解析得到对象或数组时按上述规则返回，否则返回 `{ text: "..." }`。
- 上游工具标记 `isError` 时抛出 `OBJECT_UPSTREAM_ERROR`；无可用内容时同样抛出该错误。

## 上游工具与中间转换

- 上游地址：`https://gaoyaguo.eu.cc/mcp/pto-2027`，传输类型为 Streamable HTTP。
- 绑定工具：`get_subtitle`，通过 `ctx.mcp.call("pto_subtitle", {})` 只读调用。
- 中间转换仅包括：校验引用格式、限定单例 `default`、提取 `structuredContent` 或文本内容、解析 JSON、对数组和标量结果做对象化归一化。
- 不读取关联对象，不预取分页，不缓存结果，不进行跨对象筛选或分析；需要进一步组合时由 Agent 在 Python 中处理。
- 说明：仓库证据未包含上游 `tools/list` 或输入 Schema，本包依据对象名 `subtitle` 绑定无参工具 `get_subtitle`。部署前应核对上游实际工具名与参数；若上游工具名或参数不同，只需同步修改 `gateway.yaml` 的工具名和 `index.mjs` 中的调用参数，不应伪造上游返回结构。

## 部署

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 放入扩展包目录。
2. 将 `gateway.yaml` 中的 `search.sources` 片段合并到网关私有源配置，并保留 `extensions` 下以 adapterId 为键的 `mcp_sources`。
3. 启动或重载网关。运行时不需要安装 npm 依赖，`index.mjs` 为单文件 ESM。
4. 网关运行环境需能出站访问 `https://gaoyaguo.eu.cc/mcp/pto-2027`。

## 凭据要求

上游登记信息显示这是公开的远程 MCP 端点，因此当前网关配置不包含任何凭据或 `env:` 占位符。若实际部署时网关要求认证，应由部署方在私有网关配置中自行增加认证头并使用 `env:NAME` 注入密钥，不要把真实凭据写入扩展包或 README。

## 未实测情况

本次交付未实际调用上游端点，未验证 `get_subtitle` 是否真实存在、是否接受空参数以及实际返回字段。已知信息仅来自任务给出的服务登记信息和静态站点构建文件；静态站点本身不包含 MCP 工具清单。上线前应以一次真实的 `get_subtitle` 读取确认响应结构，并据此决定是否需要调整工具名、参数或对象 Schema。
