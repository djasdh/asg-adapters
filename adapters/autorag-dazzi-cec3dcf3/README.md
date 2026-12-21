# autorag-dazzi-cec3dcf3

## 定位

本扩展把 AutoRAG / Dazzi 的本地只读 MCP 能力封装为两类业务能力：

1. 一次语料搜索，返回候选文件引用；
2. 按文件引用读取指定文件的解析镜像或纯文本内容。

适配器身份为 `autorag-dazzi-cec3dcf3`，上游平台是 AutoRAG / Dazzi。代码只通过 `ctx.mcp.call` 访问 `autorag.search` 和 `autorag.read`，不调用刷新、报告、转换、写入或其他非只读工具。

未实现 `chat`、`citation`、`email` 独立对象。原因是本次可见证据只证明存在通用语料搜索、解析镜像读取、文件名搜索和状态类工具，没有证明存在可按稳定 ID 冷启动读取聊天、引用或邮件的独立 MCP 业务接口；不把搜索结果中的临时片段或内部工具参数伪装成对象。

## 部署与凭据

`gateway.yaml` 使用本地 stdio 方式启动固定版本包：

```text
npx -y -p @autorag/librarian@2.18.0 autorag-mcp
```

运行前需要：

- 设置环境变量 `AUTORAG_CONFIG`，值为本机 AutoRAG `config.json` 的绝对路径；
- 已按 AutoRAG 的本地流程执行 `autorag lite init` 和 `autorag lite refresh`，使解析镜像和检索索引就绪；
- 设置 `AUTORAG_MCP_READ_ONLY=1`，保持只读工具面；
- 网关进程能够访问该配置文件及其索引工作区。

本地 stdio 模式不需要 Dazzi OAuth。上游另有 `https://relay.dazziapp.com/mcp` 的远程 streamable HTTP 入口，但需要 Dazzi 登录或 OAuth 凭据，本次没有可用凭据，因此未把它配置为默认来源。README 不包含任何实际凭据。

## 业务能力与输入输出

### 搜索

- 输入：`query`，必填非空字符串；`options.recallLimit`，可选召回数量，内部限制为 1 到 100，缺省为 10。
- 上游工具：`autorag.search`。
- 上游入参：`{ query, topK }`。不使用 `scope`、时间窗、`strict`、`datasourceIds`、`methods` 或 `local`，因为当前适配器入口未暴露这些业务参数。
- 中间转换：读取上游 `results` 数组；每条结果必须有非空字符串 `source`。把 `source` 用 `encodeURIComponent` 编码后拼成 `autorag-dazzi-cec3dcf3@file=<encoded>`；文本由序号、来源、有限数值分数和压成单行的内容摘要组成，摘要最多 1200 字符。
- 输出：成功时为 `{ ok: true, latencyMs, results: [{ ref, text }] }`。失败时为 `{ ok: false, latencyMs, error: { kind: "api", message } }`。
- 不返回 `candidateFiles`、内部方法名、诊断细节等未稳定约定的附加结构，不把上游工具逐个暴露。

### 文件读取

- 地址格式：`autorag-dazzi-cec3dcf3@file=<percent-encoded path>`。
- 示例：`autorag-dazzi-cec3dcf3@file=README.md`。
- 输入：地址中的 percent-encoded 路径，解码后必须非空且不含 NUL。
- 上游工具：`autorag.read`。
- 上游入参：`{ path, offset: 1, limit: 200 }`。暂不开放行号翻页参数；读取结果保持上游原样。
- 输出：`{ type: "file", data }`，其中 `data` 是 `autorag.read` 的只读响应对象。
- 错误码：地址格式或编码错误为 `OBJECT_INVALID_REF`；认证不足为 `OBJECT_AUTH_REQUIRED`；上游明确表示不存在为 `OBJECT_NOT_FOUND`；其他上游或解析失败为 `OBJECT_READ_FAILED`。

`README.md` 是可直接解析的地址格式示例；它必须确实位于已配置的搜索根目录内并已被 AutoRAG 识别，才能通过 `autorag.read` 读到。若实际语料没有该文件，应替换为索引中真实存在的路径。上游也支持读取 PDF、Office、HWP、EML 等已生成的解析镜像路径。

## 上游证据与边界

- 已依据的上游工具名和入参来自 `src/mcp/server.ts`：`autorag.search` 接受 `query`、可选 `topK`；`autorag.read` 接受 `path`、可选 `offset` 和 `limit`；二者均标记为只读。
- 搜索结果映射使用服务端明确返回的 `results[].source`、`score`、`content`。没有猜测 `candidateFiles` 的内部形状。
- 文件读取响应按上游 `structuredContent` 原样返回，并兼容 JSON 文本内容；未假设 `content`、`lines` 等具体字段名。
- 关联对象不预取；搜索只返回文件引用，是否继续读取由调用方决定。
- 跨结果组合、筛选、排序和导出由 Agent 在 Python 中完成，不在适配器内实现。

## 未实测情况

本次未启动 `@autorag/librarian@2.18.0`，未连接真实 AutoRAG 工作区或 Dazzi 中继，也未验证以下环境相关事项：

- npm 包中 `autorag-mcp` 可执行文件是否可由 `npx -p ... autorag-mcp` 正确解析；
- 目标机器上的 `AUTORAG_CONFIG`、解析镜像和索引是否已就绪；
- 搜索结果中的 `source` 是否全部能由 `autorag.read` 直接读取，尤其是虚拟数据源路径；
- `autorag.read` 在索引未就绪、文件不存在或无权限时的具体错误文本。

实现按上游公开源码中的工具 Schema 与错误封装编写；实际部署前应使用一个已执行初始化和刷新的本地工作区，先调用 `autorag.search` 再解析一个真实文件引用进行端到端验证。
