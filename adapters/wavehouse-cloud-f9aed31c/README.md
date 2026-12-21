# WaveHouse Cloud 适配器（wavehouse-cloud-f9aed31c）

## 一、业务对象与地址

| 对象类型 | 地址格式 | 说明 |
| --- | --- | --- |
| `project` | `wavehouse-cloud-f9aed31c@project=<project_id>` | WaveHouse Cloud 托管项目的元数据 |
| `api` | `wavehouse-cloud-f9aed31c@api=<api_key_id>` | API 密钥的元数据（不返回密钥明文） |

- 地址由 `index.mjs` 自行解析，只接受 `[A-Za-z0-9][A-Za-z0-9._-]{0,127}` 形式的标识，不合法时抛出 `OBJECT_INVALID_REF`。
- 已知 ref 可直接冷启动 `resolve`，不依赖先前的搜索结果或会话状态。
- `api` 对象在返回记录中带有 `project_id` / `projectId` / `project.id` 之一且格式合法时，通过顶层 `links.project` 指向所属项目；适配器不会预取项目。
- `project` 对象不生成链接；项目下的 API 密钥集合需要由 Agent 按业务需要另行处理，本适配器不擅自列举首项。

## 二、业务输入与输出

### 搜索（`engine.id = gateway.search:wavehouse-cloud-f9aed31c`）

- 输入：`query`（必填，非空业务关键字，如项目名、slug 或描述片段），可选 `options.recallLimit`（默认 10）。
- 处理：调用上游 `list_projects`（参数 `{ query }`），在本地按项目 `id` / `name` / `slug` / `description` 做不区分大小写的过滤，跳过标识无法生成合法 ref 的记录。
- 输出：`{ ok: true, latencyMs, results: [{ ref, text }] }`，每条 `text` 压成单行，最多 300 字符。
- 失败：`{ ok: false, latencyMs, error: { kind: 'api', message } }`，不把工具错误当作候选数据。

### 对象读取（`resolve`）

- `project=<id>`：调用上游 `get_project`（参数 `{ project_id }`），从响应的 `project` / `item` / `data` 字段或响应本身取出对象，返回 `{ type: 'project', data }`。
- `api=<id>`：调用上游 `get_api_key`（参数 `{ api_key_id }`），从响应的 `api_key` / `apiKey` / `key` / `data` 字段或响应本身取出对象，返回 `{ type: 'api', data, links }`。
- 响应解析顺序：优先 `structuredContent`，否则拼接 `content[].text` 并尝试 `JSON.parse`；`isError` 为真时按错误文本映射：认证/令牌类错误抛 `OBJECT_AUTH_REQUIRED`，未找到类错误抛 `OBJECT_NOT_FOUND`，其余抛普通错误。

## 三、上游工具与中间转换

| 私有绑定名 | 上游原生工具 | 用途 |
| --- | --- | --- |
| `wavehouse_cloud_list_projects` | `list_projects` | 搜索候选项目 |
| `wavehouse_cloud_get_project` | `get_project` | 读取单个项目 |
| `wavehouse_cloud_get_api_key` | `get_api_key` | 读取单个 API 密钥元数据 |

- 中间转换全部集中在 `index.mjs`：地址解析与标识合法性校验、参数名映射（`project_id` / `api_key_id`）、响应解包、错误码映射、候选过滤与单行摘要、`api` 到 `project` 的链接生成。
- 上游传输为单一直连：`https://mcp.wavehouse.cloud`（streamable HTTP），三个工具各自一个 `adapter_only` 实例，全部放入 `extensions.wavehouse-cloud-f9aed31c.mcp_sources`。
- 不提供写操作（不创建组织、项目或密钥）。

## 四、部署与凭据要求

1. 将四个文件放入网关扩展目录，扩展键与 manifest 的 `adapterId` 均为 `wavehouse-cloud-f9aed31c`。
2. 设置环境变量 `WAVEHOUSE_MCP_TOKEN`，值为 WaveHouse Cloud 账户的 MCP 访问令牌（Bearer 令牌）；`gateway.yaml` 中仅以 `env:WAVEHOUSE_MCP_TOKEN` 占位，仓库中不包含任何实际凭据。
3. 若上游要求不同的请求头名称或令牌前缀，需在网关环境侧调整，适配器代码不接触凭据。
4. 上游服务为远端托管服务，需要网关所在环境能访问 `https://mcp.wavehouse.cloud`，超时设置为 30000 ms。

## 五、未实测情况与假设

- 任务材料只提供了 WaveHouse 仓库的服务端 Go 代码节选与 MCP 注册信息（名称、URL、版本 1.79.0、远程类型），没有提供云端 MCP 的工具清单、输入 Schema 或实际账号凭据，因此未能对真实上游执行端到端实测。
- 依据注册描述“Create orgs, projects and API keys; load and query data in managed WaveHouse + ClickHouse”推断读取工具名为 `list_projects`、`get_project`、`get_api_key`，参数名推断为 `{ query }`、`{ project_id }`、`{ api_key_id }`，响应包装字段按常见形态做了兼容解包。若实际 MCP 工具名或参数名不同，需要按真实 Schema 调整 `index.mjs` 中的调用名与参数，以及 `gateway.yaml` 的 `tool` 字段；在这些名称核实前，对象读取与搜索可能返回上游错误而非数据。
- manifest 中的示例 ref 仅示范地址格式（`analytics`、`demo-project`、`ak_demo`、`key_123456`），实际可读的 ID 取决于已登录账号中的真实项目与密钥；未验证这些示例 ID 在真实租户中存在。
- 认证方式按 Bearer 令牌通过 `Authorization` 头传递实现；若上游使用其他认证流程（如 OAuth 交互授权），网关凭据配置需相应调整。
- 本次未验证 `list_projects` 是否支持 `query` 参数：若不支持，上游可能忽略该参数并返回全部项目，本地过滤仍会裁剪结果，但分页/召回数量可能受影响。
