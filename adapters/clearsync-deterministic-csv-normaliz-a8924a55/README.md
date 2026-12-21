# ClearSync 适配器

## 上游与身份

- 适配器 ID：`clearsync-deterministic-csv-normaliz-a8924a55`
- 上游服务：ClearSync — Deterministic CSV Normalizer & Schema Drift Auditor，注册表标识 `io.github.nsangwan/clearsync`，版本 `1.0.2`
- 上游代码仓库：`nsangwan/clearsync-importer`
- MCP 地址：`https://clearsync.pistacks.com/mcp`，传输方式为 Streamable HTTP
- 本适配器只读访问两个上游工具：`get_profile` 与 `get_snapshot`，不调用保存、删除、导入、导出或其他写操作。

## 可寻址对象

本适配器把 ClearSync 中需要私有工作区的两类数据映射为独立地址：

- `schema=<profileId>`：工作区保存的规范化档案，包含 PipelineSpec 及其字段映射、规范化步骤和 upsert 策略。解析时调用 `get_profile`。
- `product=<snapshotId>/<sku>`：某个目录快照中的一条现有商品记录。解析时先调用 `get_snapshot`，再按 `normalizedKey`、`sku` 等字段定位；精确匹配失败时再做一次不区分大小写的匹配。SKU 建议使用快照中实际保存的规范化键。

示例：

```text
clearsync-deterministic-csv-normaliz-a8924a55@schema=3f2a9c1e-7b4d-4e0a-9a11-6d2f8c0b1234
clearsync-deterministic-csv-normaliz-a8924a55@product=8c1d5e70-2a4b-4f6d-b9e3-1f7a0c2d9e55/SKU-1001
```

示例中的 UUID 与 SKU 仅用于展示地址格式，不代表上游已存在的数据。地址中的 `profileId`、`snapshotId` 和 `sku` 会按 URL 组件解码；商品地址使用第一个未编码的 `/` 分隔快照 ID 与 SKU，因此 SKU 内的斜杠应编码为 `%2F`。

## 凭据与前置条件

- 上游说明指出，档案与快照读取需要私有工作区标识，并在 MCP 请求中携带 `X-Workspace-Id`。
- 网关通过环境变量 `CLEARSYNC_WORKSPACE_ID` 注入该请求头，仓库与本适配器中均不包含实际工作区标识或其他凭据。
- 部署前需要准备一个真实工作区 UUID，并确认该工作区下已经存在目标档案或快照。新工作区、无档案或无快照时无法给出可读取的示例对象。
- 免费额度与 Pro 额度、每月输入行数限制由上游管理；本适配器不实现计费、许可激活或额度查询。材料中没有可证明无需工作区即可读取这两类对象的公开示例。

## 部署

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 和本说明放入网关的扩展目录。
2. 在网关运行环境中设置 `CLEARSYNC_WORKSPACE_ID`，值为拥有目标档案和快照的工作区 UUID。
3. 合并或加载 `gateway.yaml` 中的两个 MCP 源，并确保扩展 `clearsync-deterministic-csv-normaliz-a8924a55` 的 `mcp_sources` 同时包含 `clearsync_get_profile` 和 `clearsync_get_snapshot`。
4. 重启网关后，使用上面的 ref 直接调用 `resolve`。适配器不依赖先前的搜索、工具列表、会话或对话状态。

## 未实测与注意事项

- 本次交付未连接线上 MCP 服务，未实际验证鉴权、返回结构或对象是否存在。
- 提供的材料包含项目说明、入口代码片段和类型定义，但没有包含 MCP 工具清单及每个工具的参数 Schema。当前实现依据说明中的“Profiles and snapshots require a private workspace ID”以及“现有目录快照”语义，绑定到 `get_profile({profileId})` 与 `get_snapshot({snapshotId})`。上线前必须通过上游 `tools/list` 核对这些工具名、参数名和响应包装是否一致；若上游名称不同，需要同步修改 `gateway.yaml` 的 `tool` 以及 `index.mjs` 中的调用名。
- 响应解析已兼容直接对象、`profile`/`snapshot` 包装，以及快照内 `items`、`records`、`catalog`、`products`、`rows`、`snapshotItems`、`data` 下的数组或映射。若上游实际结构不同，需要按真实 Schema 调整。
- 上游工具名或参数不匹配、工作区标识缺失/无权限、对象不存在、响应不是 JSON 等情况会分别以 `UPSTREAM_ERROR`、`OBJECT_AUTH_REQUIRED`、`OBJECT_NOT_FOUND` 或 `OBJECT_INVALID_REF` 报错，不会返回空壳对象。
- 材料没有给出可验证的搜索工具或搜索参数，因此未声明 `provides:["search"]`，也未实现搜索入口或分页；避免猜测不存在的搜索能力。
- 上游的档案/快照列表、删除、保存、CSV 规范化执行、结构漂移修复等功能未在本适配器中暴露。
