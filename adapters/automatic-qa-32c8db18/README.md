# automatic-qa-32c8db18

Automatic QA 只读 ASG 适配器，将上游 MCP 的三个只读工具映射为可独立寻址的业务对象。

## 上游与地址

- 上游项目：`Arclay-tn/automatic-qa-mcp`，固定版本 `0.2.1`，修订 `e3d871ad0093f81ed6b0ff34f8e9388c8403b9dd`
- 托管 MCP 地址：`https://automatic-qa.arclay.tn/mcp`（Streamable HTTP，无状态）
- 接入说明：`https://automatic-qa.arclay.tn/integrations/mcp`
- 上游提供三个工具：`scan_url`、`explain_finding`、`fix_prompt`

## 对象与能力

| 对象 | 地址示例 | 上游工具 | 说明 |
| --- | --- | --- | --- |
| `scan` | `automatic-qa-32c8db18@scan=https://example.com` | `scan_url` | 扫描公开网站首页，返回安全响应头得分、发现项、报告链接和监控链接 |
| `finding` | `automatic-qa-32c8db18@finding=header.hsts` | `explain_finding` | 读取发现项解释、修复步骤与验证命令 |
| `fix` | `automatic-qa-32c8db18@fix=header.hsts.cursor` | `fix_prompt` | 按发现项和 AI 编码工具生成修复提示词 |

说明：

- `fix` 工具只支持 `lovable`、`cursor`、`bolt`、`claude-code`。地址中最后一个点之后是工具名，其余部分是发现项 ID。
- `finding` 是独立可冷启动对象，已知发现项 ID 无需先执行扫描。`fix` 也可由已知发现项 ID 直接读取。
- `scan` 会实时访问目标公开网站并调用公共评分器，属于开放世界只读检测，不是渗透测试。
- 适配器不提供搜索能力：上游没有搜索工具，不能对站点内容或发现项做可信的全文检索。
- 返回数据以实际上游响应为准，适配器不伪造字段；上游仅返回文本时，对象数据为 `{ "text": "..." }`。

## 凭据要求

上游使用免费的公共评分器，不需要 API Key、账号或登录。托管端点无需配置任何凭据，因此 `gateway.yaml` 中没有认证头。

公共评分器按客户端限流：约每分钟 6 次响应头检查和 3 次密钥检查，触发限流时上游通常返回 429，需要等待后重试。

## 部署

将 `gateway.yaml` 中的 `search.sources` 与 `extensions` 片段加入 ASG 网关配置即可。三个原生工具分别绑定为三个 MCP 源实例，全部列入扩展的 `mcp_sources`：

- `automatic_qa_scan_url` → `scan_url`
- `automatic_qa_explain_finding` → `explain_finding`
- `automatic_qa_fix_prompt` → `fix_prompt`

也可以改为本地 stdio 启动上游，此时将传输改为类似：

```yaml
transport:
  type: stdio
  command: npx
  args: ["-y", "-p", "@arclay/automatic-qa-mcp@0.2.1", "automatic-qa-mcp"]
```

本地方式需要 Node.js 20 或更高版本，且同样不需要凭据。默认托管配置无需安装依赖或启动本地进程。

## 限制与安全说明

- 上游仅扫描公开主机名的首页，会拒绝 IP 地址、localhost、私有或内部名称、带端口的地址、带凭据的 URL 以及非 http/https 协议。
- 不返回发现的密钥明文，只报告密钥类型与排查位置。
- 得分满分 7 分，检查 7 项安全响应头，并检查首页 JavaScript 中可能暴露的 API 密钥和 source map。
- 适配器全程只读，不调用任何写操作；所有上游访问均通过 `ctx.mcp.call`。

## 未实测情况

- 本交付未在任务环境中实际请求托管端点，也未验证 429 的具体响应结构。
- 上游文档只描述了工具的语义与输入，没有给出完整的 `structuredContent` 字段清单；因此适配器原样保留结构化响应，实际字段名需在联调时以上游返回为准。
- 当上游只返回纯文本时，适配器使用 `{ "text": "..." }` 包装，未进一步猜测解释或提示词的字段结构。
- 已知发现项 ID 示例可冷启动调用，但若传入不存在的发现项 ID，上游可能返回工具错误，适配器会抛出 `OBJECT_NOT_FOUND`。
- 本地 `npx` 启动方式依据上游 `package.json` 的 `bin` 与版本信息编写，未实际安装运行。
