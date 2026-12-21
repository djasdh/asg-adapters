# beycom-onetool-5c782c8e

OneTool MCP（`beycom/onetool-mcp`）的单源 ASG 适配器。它只对外暴露三类业务对象和一类模型搜索能力，不把上游工具逐个映射成业务能力。

## 业务对象

| 对象 | 业务输入（ref） | 业务输出 | 说明 |
|---|---|---|---|
| `model` | `beycom-onetool-5c782c8e@model=<OpenRouter 模型 id>`，例如 `model=openai/gpt-4o-mini` | `{type:"model", data:{id,name,...}}` | 按完整模型 ID 精确读取；搜索只负责发现候选，不代替精确读取。 |
| `database` | `beycom-onetool-5c782c8e@database=<percent-encoded db_url>#<table>`，例如 `database=sqlite%3A%2F%2F%2F%3Amemory%3A%23sqlite_master` | `{type:"database", data:{table,schema,sample}}` | 一个 ref 对应一张表；同时读取表结构和最多 10 行样例。不返回连接串。 |
| `file` | `beycom-onetool-5c782c8e@file=<path>`，例如 `file=README.md` | `{type:"file", data:{path,content,...}}` | 直接读取单个文件文本内容。 |

对象读取均支持冷启动：只要 ref 合法且上游环境可访问，不需要先执行搜索或保留会话状态。三种对象都没有额外的 `links`，因为上游这些读取没有需要后续展开的关联对象。

### `database` 地址格式

`database=` 后面是 `db_url#table` 的 URL 编码结果。也可以直接写未编码的 `db_url#table`，适配器会识别包含 `://` 的原始形式。解析时取最后一个 `#` 分隔连接串与表名。

示例使用内存 SQLite 的 `sqlite_master` 系统表，不需要外部文件或凭据；该表通常没有业务数据行，因此 `sample` 可能为空，但可以验证数据库读取链路。

## 搜索能力

- 引擎 ID：`gateway.search:beycom-onetool-5c782c8e`
- 引擎名称：`beycom-onetool-5c782c8e`
- 业务输入：查询字符串、`recallLimit`（1 到 50，默认 10）
- 业务输出：`{ok, latencyMs, results:[{ref,text}]}`
- 行为：调用上游模型搜索，把结果转换为可直接传给 `resolve` 的 `model=...` 引用。`text` 为单行模型名称、ID 和上下文长度摘要。

搜索失败返回 `{ok:false, latencyMs, error:{kind:"api", message:"..."}}`，不伪造候选。

## 上游工具与中间转换

| 适配器内部调用键 | 上游原生工具 | 业务用途 | 必要转换 |
|---|---|---|---|
| `beycom_models` | `package_models` | 搜索模型、按模型 ID 精确读取 | 传 `query`、`limit`，模型 ID 含 `provider/model` 时同时传 `provider`。搜索时从 `structuredContent` 或文本 JSON 中提取模型数组；精确读取时先按完整 ID 搜索，找不到再用 `/` 后的名称重试，仍必须精确匹配 `id`，不取第一条近似结果。 |
| `beycom_db_schema` | `db_schema` | 读取指定表结构 | 传 `{table_names:[table], db_url}`。 |
| `beycom_db_sample` | `db_sample` | 读取指定表样例 | 传 `{table, db_url, limit:10}`。 |
| `beycom_file_read` | `file_read` | 读取文件内容 | 传 `{path}`；把上游文本或结构化结果包装成统一的 `{path,content}` 对象。 |

上游工具参数名、返回字段和文本格式按材料中的 `package.models(query, provider, limit)`、`db.schema(table_names, db_url)`、`db.sample(table, db_url, limit)`、`file.read(path)` 说明实现。MCP 原生工具名在节选中未直接列出，本适配器按 OneTool 的 `pack_function` 命名方式绑定为 `package_models`、`db_schema`、`db_sample`、`file_read`。

错误处理：

- 上游 `isError` 或调用异常转为对象读取错误。
- 模型 ID 不存在转为 `OBJECT_NOT_FOUND`。
- 上游错误文本包含权限、连接认证、路径越界等关键词时转为 `OBJECT_AUTH_REQUIRED`。
- 其他读取失败为 `OBJECT_READ_FAILED`；地址格式错误为 `OBJECT_INVALID_REF`。

## 部署

将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 放入 ASG 扩展包目录。`gateway.yaml` 为每个原生工具建立独立私有源，并在 `extensions.beycom-onetool-5c782c8e.mcp_sources` 中登记。

当前启动方式假设 OneTool 通过 PyPI 包 `onetool-mcp` 发布，并提供 `onetool-mcp` 可执行入口：

```yaml
transport:
  type: stdio
  command: uvx
  args: ["--from", "onetool-mcp[util,dev]", "onetool-mcp"]
```

每个内部源都会启动一个 OneTool 进程。`util,dev` 用于包含文件、包查询和数据库工具所需的依赖。材料未给出固定版本号，因此没有锁定 `onetool-mcp` 版本；生产部署应按实际发布版本补上 `@版本` 或使用固定虚拟环境。

数据库工具还要求目标数据库的 SQLAlchemy 驱动在 OneTool 运行环境中可用；模型搜索要求容器可访问 OpenRouter 公共模型接口。

## 凭据要求

- `model` / 模型搜索：文档未要求 API Key，读取的是 OpenRouter 模型目录公共接口。不需要向本适配器提供凭据。
- `database`：不需要 OneTool `secrets.yaml` 中的专用密钥，但 `db_url` 自身可能包含数据库用户名和密码。该连接串会被编码进 ref，调用方和日志系统应把 `database` ref 视为敏感信息；不要把真实凭据写入示例或提交到仓库。远程数据库还需要网络可达和对应驱动。
- `file`：不需要凭据，但 OneTool 文件工具只能读取其运行工作目录及 `tools.file.allowed_dirs` 允许的路径，并受排除模式、文件大小上限限制。`README.md` 示例要求 OneTool 进程工作目录中存在该文件；否则应改用允许目录内的真实文件路径。

本文件不包含任何实际凭据。

## 未实测情况

- 未连接真实 OneTool MCP 进程进行端到端实测；上游 MCP 原生工具名、控制台入口名和返回 JSON 结构来自节选文档与命名约定，需在真实环境中确认。
- 模型搜索使用公开的 OpenRouter 模型目录，但具体模型 ID（示例 `openai/gpt-4o-mini`）会随上游目录变化。
- 文件示例 `README.md` 取决于 OneTool 进程的工作目录和允许目录配置。
- 数据库示例使用内存 SQLite 的 `sqlite_master`；不同 SQLAlchemy 版本或 OneTool 的 `db_schema` 实现对系统表的反射结果可能不同。业务使用时应换成真实可访问的数据库连接串和表名。
