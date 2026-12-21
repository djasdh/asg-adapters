# Freedom Tool ASG 适配器（freedom-edd4ae97）

## 概览

本扩展把 Freedom Tool 上游 MCP 的公开研究能力封装为两个业务对象：`deployment`（独立投票部署）和 `poll`（公民投票）。适配器只做按地址读取，不提供搜索，不预取关联数据，也不把上游工具逐一暴露为业务能力。

- 扩展标识：`freedom-edd4ae97`
- 入口：`index.mjs`
- 依赖：无额外 npm 依赖
- 上游：`https://freedomtool.org/mcp`（Streamable HTTP）

## 业务输入

### deployment

- 地址格式：`freedom-edd4ae97@deployment=<id>`
- 示例：`freedom-edd4ae97@deployment=1`
- 语义：读取指定 ID 的独立投票部署公开信息。
- 标识：`<id>` 为上游部署标识，冷启动即可直接寻址，不依赖先前的搜索或会话。

### poll

- 地址格式：`freedom-edd4ae97@poll=<id>`
- 示例：`freedom-edd4ae97@poll=1`
- 语义：读取指定 ID 的公民投票公开信息。
- 标识：`<id>` 为上游投票标识，冷启动即可直接寻址。

## 业务输出

`resolve(address, options, ctx)` 成功时返回：

```js
{
  type: 'deployment' | 'poll',
  data: { /* 上游返回的对象型 JSON */ }
}
```

- 返回的 `data` 保留上游字段，不做二次加工。
- 上游返回数组、标量或空内容时按失败处理，不把错误包装成业务对象。
- 当前未生成 `links`，因为上游证据中没有可验证的关联引用格式，也不进行预取。

错误行为：

- 地址不是 `deployment=<id>` 或 `poll=<id>`：`OBJECT_INVALID_REF`
- 上游工具调用报错且文本含认证/权限特征：`OBJECT_AUTH_REQUIRED`
- 上游工具调用报错且文本含未找到特征：`OBJECT_NOT_FOUND`
- 上游返回空对象或 `null`：`OBJECT_NOT_FOUND`
- 上游返回非 JSON、非对象或空内容：普通错误，由调用方按失败处理

## 上游工具及中间转换

适配器通过 `ctx.mcp.call` 只读调用以下上游工具：

| 业务对象 | 上游工具 | 传入参数 | 说明 |
| --- | --- | --- | --- |
| `deployment` | `deployment` | `{ id: <部署标识> }` | 将业务地址中的 `<id>` 直接作为对象标识传入 |
| `poll` | `poll` | `{ id: <投票标识> }` | 将业务地址中的 `<id>` 直接作为对象标识传入 |

响应转换顺序：

1. 检查 `result.isError`，若为 true，提取 `content` 中 `type === "text"` 的文本并映射为错误。
2. 优先采用 `result.structuredContent`。
3. 若无结构化内容，则拼接 `content` 中的文本字段并按 JSON 解析。
4. 校验结果必须是对象，空值按未找到处理。

不调用上游的写入、管理或登录类接口。

## 部署

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 作为完整扩展包部署。
2. 网关按 `freedom-edd4ae97` 加载扩展；`gateway.yaml` 中的 `extensions` 键与 manifest 的 `id` 完全一致。
3. 上游采用远端 MCP，`command`/`args` 不适用；两个私有来源分别绑定一个原生工具，并声明 `adapter_only: true`。
4. 无需本地安装上游包，无需构建步骤。

## 凭据要求

- 上游文档给出的 MCP 地址为公开远端端点，适配器未内置任何凭据，也假设匿名可读。
- 若部署环境实际要求鉴权，可在 `gateway.yaml` 的两个 `transport` 下增加 `headers`，使用 `Authorization: "env:FREEDOM_TOOL_API_KEY"` 之类的环境变量占位，不要把真实密钥写入文件。
- 本次未获得可用密钥，因此未验证鉴权路径。

## 未实测情况与限制

- 本包未在本次回答中联网实测；示例中的 `1` 是按地址格式给出的待验证标识，不能保证对应生产数据。上线前应使用上游实际返回的部署 ID 与投票 ID 替换示例，并用真实请求验证。
- 任务证据仅给出对象/工具名称 `deployment`、`poll` 与远端地址，未包含完整的工具输入 Schema。当前实现按这两个工具接收 `{ id }` 对象标识进行定位；若上游 Schema 使用其他参数名，只需在 `index.mjs` 调用参数处调整映射，不应改变业务地址格式。
- 未发现可验证的搜索类上游工具，因此不声明 `provides: ["search"]`，也不注册搜索运行时。
- 未验证上游是否支持“按部署反查投票”或“按投票反查部署”的关联引用，因此未生成 `links`；需要组合分析时由 Agent 在读取对象后决定后续读取。
