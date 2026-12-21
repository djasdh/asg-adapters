# BeaconMFG 中国供应商名录适配器

## 上游

- 名称：BeaconMFG – China Supplier Directory（供应商灯塔）
- MCP Registry 标识：`io.github.eiry16/beacon-mfg-mcp`
- 上游版本：`1.13.13`
- 仓库：<https://github.com/eiry16/beacon-mfg>
- 远程 MCP 地址：<https://beacon-mfg.cn/mcp>（Streamable HTTP）
- 任务给定修订：`09bab862fd3eb985c5fd0610ce5960e353a84127`

上游 README 说明该服务提供中国经营主体的公开记录，按 GB/T 4754 行业归档，中英双语，并称 `search_vendors`、`get_vendor`、`get_capability_card` 为远程端点已验证可用的工具。本适配器只使用其中的只读工具 `search_vendors` 与 `get_vendor`。

## 对象与地址

### `vendor`

中国经营主体（供应商、制造商、工厂、服务商）的公开记录。

地址格式：

```text
beaconmfg-china-supplier-directory-b53534c5@vendor=<供应商ID>
```

示例：

```text
beaconmfg-china-supplier-directory-b53534c5@vendor=914403001922038216
```

示例中的 `914403001922038216` 是公开的统一社会信用代码格式样本，仅用于展示可解析的地址格式；实际是否收录及能否命中取决于上游数据。

解析逻辑：

1. 从地址中取出并解码 `vendor=` 后的供应商 ID。
2. 调用网关实例 `beaconmfg_get_vendor`，对应上游工具 `get_vendor`，参数为 `{ "id": "<供应商ID>" }`。
3. 从 MCP 的 `structuredContent` 或文本 JSON 中读取记录，兼容 `vendor`、`data` 包裹层，也兼容单元素数组。
4. 返回 `type: "vendor"` 与上游记录，不裁剪、不改写业务字段。
5. 上游明确报不存在时抛出 `OBJECT_NOT_FOUND`；要求授权时抛出 `OBJECT_AUTH_REQUIRED`；其余上游错误或非 JSON 响应抛出 `OBJECT_UPSTREAM_ERROR`。

搜索返回的引用也使用同一格式：优先取记录中的 `id`、`vendor_id`、`uscc`、`credit_code` 等标识字段，并用 `encodeURIComponent` 编码，因此搜索结果中的 ID 可以冷启动直接交给 `resolve`，不依赖之前的搜索上下文。

## 搜索

`provides` 包含 `search`，提供引擎 `gateway.search:beaconmfg-china-supplier-directory-b53534c5`。

- 调用网关实例 `beaconmfg_search_vendors`，对应上游工具 `search_vendors`。
- 参数为 `{ "query": "<用户查询>" }`，不额外传递未在证据中确认的行业、地区或分页参数。
- 从 `structuredContent` 或文本 JSON 中提取 `vendors`、`items`、`results`、`records`、`list` 数组，兼容 `data` 包裹；解析规则同 `vendor`。
- 结果按 `ref` 去重，文本压成单行，包含企业名称、行业、地区与摘要等上游已有字段。
- `options.recallLimit` 只用于在本地截断返回条数，默认 10，最大 50；不会向上游请求分页。
- 空查询、上游错误、超时或非 JSON 响应均返回 `{ ok: false, latencyMs, error: { kind: "api", message } }`。

## 部署

将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 按 ASG 网关的扩展目录约定部署，并确保 `gateway.yaml` 片段合并进网关配置。

网关绑定两个独立 MCP 实例：

| 网关实例 | 上游工具 | 用途 |
| --- | --- | --- |
| `beaconmfg_search_vendors` | `search_vendors` | 关键词搜索供应商 |
| `beaconmfg_get_vendor` | `get_vendor` | 按供应商 ID 冷启动读取记录 |

两者均使用远端 Streamable HTTP 地址 `https://beacon-mfg.cn/mcp`，单次超时 30 秒，并设置 `adapter_only: true`，不把原生工具直接暴露为普通搜索源。

本适配器不依赖 npm 安装、文件系统、本地仓库路径或会话状态。若远端不可用，可改用上游 npm 包 `beacon-mfg-mcp@1.13.13` 的 stdio 方式，但这需要另行核对本地模式下的工具参数与远端是否一致。

## 凭据要求

上游 README 声明远程端点**免费、无需注册、无需 API Key**，本适配器因此不配置任何认证头，也不需要环境变量注入密钥。

需要注意：

- 上游按出口 IP 与匿名身份限流，README 称匿名约 2,000 条记录/24 小时，单 IP 有 20,000 条硬顶；搜索返回条数会消耗额度。
- 若上游未来改为需要凭据，`gateway.yaml` 只能使用 `env:变量名` 形式注入，不得写入实际密钥；适配器会在上游返回 401/403/授权错误时给出 `OBJECT_AUTH_REQUIRED` 或带原因的搜索错误。

## 未实测事项

本次交付没有联网调用上游 MCP，也没有执行真实搜索或真实供应商读取，因此以下内容需要在部署环境中用实际 `tools/list` 与少量样例请求复核：

- `search_vendors` 的输入字段是否为 `query`，以及是否还要求行业、地区、分页等必填参数。
- `get_vendor` 的输入字段是否为 `id`；如果上游实际使用 `uscc`、`vendor_id` 等其他字段名，需要按真实 Schema 调整 `resolve` 中的参数键。
- 搜索结果和详情响应的实际 JSON 包裹层及字段名。当前实现对 `structuredContent`、文本 JSON、`data`/`vendor` 包裹和常见字段名做了兼容，但未对真实响应逐一验证。
- 示例统一社会信用代码是否确实收录于上游名录，以及远程端点当前是否仍保持无凭据公开访问。

## 只读与数据许可

- 适配器只调用 `search_vendors` 与 `get_vendor`，不调用任何写操作。
- 上游仓库声明代码为 MIT、数据为 CC BY 4.0，名录数据由 <https://beacon-mfg.win> 提供。
- 适配器不缓存、不落盘、不生成伪造供应商 ID；无法解析或上游报错时直接失败。
