# AntiWave 个人文风创作工作室适配器

## 上游

- 仓库：`HackSing/antiwave-mcp`
- 修订：`457648c252804594e5aa6a9f157d7f6a80403d76`
- 服务：AntiWave Streamable HTTP MCP
- 地址：`https://aiwave.top/api/mcp`
- 接入说明：`https://aiwave.top/connect`

本适配器只使用材料中明确标注为只读的工具 `account_status` 和 `get_content_item`，不调用生成、改写、发布或写入类工具。

## 对象与地址

- `antiwave-personal-voice-writing-stud-b511a786@account=me`：调用 `account_status`，读取当前账号的套餐、剩余积分、输入长度上限及可用文风编号等概览。
- `antiwave-personal-voice-writing-stud-b511a786@recent=studio`：调用 `get_content_item` 的最近内容列表模式，读取 Studio 最近内容。列表条目原样内嵌返回，不假设条目 ID 格式，也不生成可能无法解析的引用。

两个对象都直接调用上游工具，不依赖搜索、工具列表或历史会话。没有可验证的公开内容 ID 格式，因此未声明按 ID 读取单个内容条目的对象，也未提供搜索能力。

## 部署与凭据

采用远端 Streamable HTTP，直接由网关连接上游，不需要安装 npm 包。启动配置见 `gateway.yaml`。

所有已实现读取都要求 AntiWave 个人 API 令牌。在 AntiWave 的 `Workspace → Integrations` 创建 `aw_live_...` 令牌，并设置环境变量：

```bash
export ANTIWAVE_AUTHORIZATION="Bearer aw_live_YOUR_TOKEN"
```

环境变量值必须包含 `Bearer ` 前缀；`gateway.yaml` 只保存 `env:ANTIWAVE_AUTHORIZATION` 占位符，不包含真实凭据。令牌失效、缺失或无权限时，适配器将错误标记为 `OBJECT_AUTH_REQUIRED`。

## 未实测与边界

本次未使用真实令牌连接上游，因此未实测认证、工具响应字段、错误文案及“最近内容”列表的具体包装结构。实现依据是上游说明中 `account_status` 为零积分只读账号检查、`get_content_item` 可按 ID 获取或列出最近内容。适配器只走文档支持的账号读取和最近内容列表路径；返回数据必须是对象或对象数组，否则报 `OBJECT_INVALID_RESPONSE`。没有推测上游未给出的参数、ID 规则或内容字段。
