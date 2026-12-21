# BidSparq 单源适配器

## 身份与范围

- 适配器 ID：`bidsparq-ffdf86f7`
- 上游平台：BidSparq，MCP Registry 名称 `com.bidsparq/mcp`
- 运行时服务：`mcp`
- 业务对象：`contact`（采购官员联系人档案）、`contract`（联邦合同工具/合同车辆详情）
- 不提供搜索能力：现有证据只说明了工具数量和相关工具名称，没有给出上游搜索工具的参数 Schema、查询语义或结果字段，无法可靠实现“一次搜索返回候选”。

## 业务输入

| 对象类型 | 地址格式 | 业务输入 | 说明 |
| --- | --- | --- | --- |
| `contact` | `bidsparq-ffdf86f7@contact=<contact_id>` | BidSparq 联系人 ID | 已知 ID 即可冷启动读取，不依赖之前搜索或会话 |
| `contract` | `bidsparq-ffdf86f7@contract=<vehicle_id>` | BidSparq 合同车辆 ID | 读取联邦合同工具/车辆的详情 |

标识符仅允许字母、数字以及 `._~-`，长度不超过 200。地址不合法时抛出 `OBJECT_INVALID_REF`。

## 业务输出

`resolve` 返回：

```js
{ type: 'contact' | 'contract', data: { /* 上游对象 */ } }
```

- 正常结果优先读取 MCP 的 `structuredContent`，否则解析 `content[].text` 中的 JSON；兼容被再次 JSON 编码的文本。
- 如果上游返回 `{ contact: {...} }`、`{ vehicle: {...} }`、`{ data: {...} }` 等常见包装，会解包为实际对象。
- 上游明确返回空值、空结果或 “not found” 时抛出 `OBJECT_NOT_FOUND`。
- 缺少凭据、Key 被拒绝或需要 Pro Max 时抛出 `OBJECT_AUTH_REQUIRED`。
- 其他上游错误抛出 `OBJECT_UPSTREAM_ERROR`。
- 不生成 `links`：现有证据没有给出可验证的关联对象地址，因此不预取、不猜测关联引用。

## 上游工具与中间转换

| 业务对象 | 私有网关源 | 上游 MCP 工具 | 参数转换 | 返回解析 |
| --- | --- | --- | --- | --- |
| `contact` | `bidsparq_contact_profile` | `get_contact_profile` | `contact=<id>` 转为 `{ contact_id: "<id>" }` | 解析 MCP 结果并解包联系人对象 |
| `contract` | `bidsparq_contract_vehicle` | `get_vehicle_details` | `contract=<id>` 转为 `{ vehicle_id: "<id>" }` | 解析 MCP 结果并解包合同车辆对象 |

上游 MCP 服务是一个动态代理：npm 包启动后从远端拉取工具列表和 Schema，再转发工具调用。因此适配器本身不硬编码上游响应字段，只做必要的参数转换、结果解包和错误分类。

## 部署

网关需要分别绑定两个原生工具实例，且都标记为 `adapter_only`：

```yaml
search:
  sources:
    bidsparq_contact_profile:
      type: mcp
      adapter_only: true
      tool: get_contact_profile
      transport:
        type: stdio
        command: npx
        args: ["-y", "bidsparq-mcp-server@0.1.10"]
        env:
          BIDSPARQ_API_KEY: "env:BIDSPARQ_API_KEY"
      timeout_ms: 30000
    bidsparq_contract_vehicle:
      type: mcp
      adapter_only: true
      tool: get_vehicle_details
      transport:
        type: stdio
        command: npx
        args: ["-y", "bidsparq-mcp-server@0.1.10"]
        env:
          BIDSPARQ_API_KEY: "env:BIDSPARQ_API_KEY"
      timeout_ms: 30000
extensions:
  bidsparq-ffdf86f7:
    mcp_sources:
      - bidsparq_contact_profile
      - bidsparq_contract_vehicle
```

完整内容见本包的 `gateway.yaml`。`extensions` 键、manifest 的 `id` 和对象地址前缀均严格使用 `bidsparq-ffdf86f7`。

## 凭据要求

- 必须设置环境变量 `BIDSPARQ_API_KEY`，值为 BidSparq 控制台生成的 `bsq_live_...` Key。
- 上游要求 Pro Max 计划；Key 无效、被撤销、过期或计划不足时，网关调用会失败，适配器将其归类为 `OBJECT_AUTH_REQUIRED`。
- 可选环境变量 `BIDSPARQ_BASE_URL` 用于覆盖 API 基地址；默认使用 `https://bidsparq.com`，本适配器未显式设置。
- 仓库和网关文件中不包含任何实际凭据，只使用 `env:BIDSPARQ_API_KEY` 占位。

## 示例

- 联系人：`bidsparq-ffdf86f7@contact=1`
- 合同工具：`bidsparq-ffdf86f7@contract=1`

这两个地址用于说明可直接解析的地址格式。由于未持有 BidSparq 凭据，未实测它们是否对应上游当前存在的记录，也未验证远端是否使用自增数字 ID、UUID 或其他标识格式。

## 未实测情况与已知限制

1. 本次没有可用凭据，未实际启动 `bidsparq-mcp-server@0.1.10`，未调用远端工具，也未验证真实返回结构。
2. 工具名 `get_contact_profile`、`get_vehicle_details` 来自上游公开 CHANGELOG；证据未包含这两个工具的输入 Schema。
3. 参数名 `contact_id`、`vehicle_id` 是按工具语义和常见命名推断的，未由 Schema 证实。如果远端实际使用 `id`、`vehicleId` 等参数名，需要在拿到 `tools/list` 结果后调整 `index.mjs` 中 `OBJECTS` 的 `arg`。
4. 未声明 `search` 能力，也未声明 `engine`，因为缺少可验证的搜索工具及其入参与分页语义。
5. 未实现关联对象链接和后续页，因为现有证据没有提供可解析的关联 ref 格式。
6. `contract` 在本适配器中指 BidSparq 文档所称的联邦合同工具/合同车辆（vehicle），不是泛指所有联邦授标记录。
