# vein-f232ee61 · 矿脉 VEIN 公司适配器

## 业务能力

- **搜索**：`engine.id = gateway.search:vein-f232ee61`。输入关键词，返回公司候选的单行文本和可解析的 `company` 引用。
- **对象读取**：`vein-f232ee61@company=<公司名称>`。按公司名称直接冷启动读取公司对象，不依赖搜索或会话。
- 本包只提供 `company` 一种业务对象；没有关联对象链接，也不预取其他对象。

## 业务输入与输出

### 搜索

- 输入：`query`（必填业务关键词）；`options.recallLimit` 为候选上限，默认 10。
- 输出：`{ ok, latencyMs, results }`。每条候选为 `{ ref, text }`，`ref` 形如 `vein-f232ee61@company=宁德时代`，`text` 为单行公司摘要。
- 失败：`{ ok:false, latencyMs, error:{ kind:'api', message } }`。

### 公司对象

- 输入地址：`vein-f232ee61@company=<公司名称>`，名称可做 URL 编码。
- 输出：`{ type:'company', data }`，`data` 为上游公司对象；至少应包含公司名称，其他字段原样保留。
- 错误码：`OBJECT_INVALID_REF`、`OBJECT_NOT_FOUND`、`OBJECT_AUTH_REQUIRED`、`OBJECT_UPSTREAM_ERROR`。

## 上游工具与中间转换

| 网关源键 | 上游工具 | 调用参数 | 用途 |
| --- | --- | --- | --- |
| `vein_company_search` | `search_companies` | `{ query }` | 搜索公司候选 |
| `vein_company_detail` | `get_company` | `{ name }` | 按公司名称读取公司对象 |

转换规则：

1. 通过 `ctx.mcp.call` 只读调用，优先取 `structuredContent`；没有时解析首个文本内容中的 JSON。
2. 搜索候选从数组，或 `items`、`companies`、`results`、`data` 数组中提取；只使用公司名称生成 `ref`，不向调用者暴露内部 ID。
3. 公司名称字段兼容 `name`、`company_name`、`companyName`、`title`；摘要拼接名称、代码、行业、简介并压成单行。
4. 详情响应若为 `{ found:false }` 或无法得到对象，则抛出 `OBJECT_NOT_FOUND`。
5. 上游错误若包含鉴权、401、403、token 等特征，映射为 `OBJECT_AUTH_REQUIRED`。

## 部署与凭据

1. 将本目录作为扩展 `vein-f232ee61` 部署，入口为 `index.mjs`。
2. 将 `gateway.yaml` 片段合并到网关配置，保留扩展键 `vein-f232ee61` 及两个源键。
3. 上游为远端 Streamable HTTP MCP：`https://cloud.ygwws.xyz/mcp`，必须携带 Bearer 凭据。
4. 在网关环境中设置 `VEIN_AUTHORIZATION`，值为 `Bearer <免费 API key>`。免费 key 在 `https://cloud.ygwws.xyz/signup` 领取。不要把真实凭据写入仓库。
5. 本包不依赖 npm 包或 stdio 启动命令。

## 未实测情况

- 编写环境未提供 VEIN API key，因此没有进行真实网络调用。
- 材料只提供服务级元数据，未提供服务端 `tools/list` 与入参 Schema。本包按“公司”对象建模并绑定 `search_companies`、`get_company` 及参数 `query`、`name`；部署前应以服务端实际工具清单核对。若工具名不同，修改 `gateway.yaml` 的 `tool`；若参数名或响应字段不同，同步调整 `index.mjs` 中的调用参数与解析字段。
