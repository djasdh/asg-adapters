# lastscanned 包裹跟踪与承运商目录适配器

## 1. 身份与范围

- 适配器 ID：`lastscanned-package-container-tracki-10727880`。
- 平台身份：`lastscanned`（远程 Streamable HTTP MCP，端点 `https://mcp.lastscanned.com/mcp`）。
- 平台与适配器身份分开：`lastscanned` 是上游平台名，适配器 ID 是扩展包及 `gateway.yaml` 中 `extensions` 的键名。
- 本适配器只提供两类业务原子能力：
  1. 读取指定运单的包裹跟踪对象 `package`。
  2. 读取承运商目录中的指定承运商对象 `carrier`，并通过搜索能力按关键字返回 `carrier` 候选。
- 所有上游访问只经过 `ctx.mcp.call`，不访问其他网络地址，不写上游。

## 2. 业务输入

### 2.1 包裹 `package`

地址格式：

```text
lastscanned-package-container-tracki-10727880@package=<trackingNumber>
```

- 输入是运单号，不需要先搜索或取得内部 ID。
- 示例：`lastscanned-package-container-tracki-10727880@package=9400111899223197428490`。
- 上游按运单号自动识别承运商；本适配器不替调用者选择承运商，也不调用批量查询。

### 2.2 承运商 `carrier`

地址格式：

```text
lastscanned-package-container-tracki-10727880@carrier=<code>
```

- 输入是小写承运商代码，例如 `usps`、`ups`、`fedex`、`dhl`、`yunexpress`、`4px`。
- 示例：`lastscanned-package-container-tracki-10727880@carrier=usps`。
- 调用者也可以先使用搜索能力得到候选 `ref`，再读取该引用；搜索不是读取的前置条件。

### 2.3 搜索

- 搜索运行时标识：`gateway.search:lastscanned-package-container-tracki-10727880`。
- 查询是承运商代码、名称或区域关键字，例如 `usps`、`fedex express`、`cross-border`。
- `options.recallLimit` 控制返回条数，实际范围为 1 至 50，默认 10。
- 搜索只返回 `carrier` 候选，不返回包裹，也不会自动读取候选对象。

## 3. 业务输出

### 3.1 `package`

`resolve` 返回：

```js
{
  type: 'package',
  data: {
    trackingNumber: '...',
    carrier: 'usps',
    status: 'in_transit',
    events: [/* 上游扫描事件 */]
  }
}
```

- `data` 保留上游跟踪记录中的全部字段；至少要求能识别出 `trackingNumber`（或上游的 `tracking_number`，适配器会规范为 `trackingNumber`）。
- `carrier`、`status`、`events` 按上游实际返回透传，不编造状态或事件。
- 包裹读取不预取承运商对象，也不附带额外关联对象。

### 3.2 `carrier`

`resolve` 返回：

```js
{
  type: 'carrier',
  data: {
    code: 'usps',
    name: 'USPS',
    region: 'US',
    // 其余目录字段按上游返回透传
  }
}
```

- `code` 统一转为小写，以便与地址中的 `code` 精确匹配。
- 只返回目录中的单个条目，不把整个目录伪装成单个承运商。

### 3.3 搜索

成功时返回单行文本候选：

```js
{
  ok: true,
  latencyMs: 12,
  results: [
    {
      ref: 'lastscanned-package-container-tracki-10727880@carrier=usps',
      text: 'usps — USPS (US)'
    }
  ]
}
```

- `text` 压缩为单行，避免被搜索层拆成多个候选。
- 上游错误或调用异常时返回：

```js
{
  ok: false,
  latencyMs: 12,
  error: { kind: 'api', message: '失败原因' }
}
```

## 4. 上游工具与中间转换

| 业务能力 | 私有上游绑定键 | 上游工具 | 入参 | 中间转换 |
| --- | --- | --- | --- | --- |
| 读取 `package` | `lastscanned_track_package` | `track_package` | `{ tracking_number: <运单号> }` | 解开 MCP `structuredContent` 或 `content[0].text`；从直接对象、数组或 `package`/`shipment`/`result`/`data` 包装中定位含 `trackingNumber`、`tracking_number` 或 `events` 的跟踪记录；缺失时抛 `OBJECT_NOT_FOUND`。 |
| 读取 `carrier` | `lastscanned_list_carriers` | `list_carriers` | `{}` | 取承运商数组，兼容数组本身及 `carriers`、`results`、`data.carriers`、`data` 包装；把 `code` 规范为小写后按地址中的代码精确匹配，找不到抛 `OBJECT_NOT_FOUND`。 |
| 搜索 `carrier` | `lastscanned_list_carriers` | `list_carriers` | `{}` | 读取全量目录后在适配器内按代码、名称、区域做关键字过滤和简单排序；这是本地筛选，不是上游全文搜索。 |

错误映射：

- 上游返回 `isError: true`，或传输层抛错且文本包含认证、密钥、支付、额度、限流等提示：`OBJECT_AUTH_REQUIRED`。
- 上游错误文本包含未找到、无跟踪数据、未知对象等提示：`OBJECT_NOT_FOUND`。
- 地址格式不合法：`OBJECT_INVALID_REF`。
- 搜索运行时把上述异常统一包装为 `{ ok: false, error: { kind: 'api', message } }`，不把错误文本当作对象数据。

## 5. 未实现或未声明的对象

- `container`：仓库说明提到海运线路，但节选列出的 6 个 MCP 工具中没有集装箱查询工具或集装箱编号接口，因此不提供 `container` 对象。
- `shipment`：节选只证明 `track_package` 返回包裹跟踪记录；没有与 `package` 不同的独立货运对象接口，因此不重复声明同义对象。
- `address`：`validate_address` 是地址标准化/校验能力，不是按引用冷启动读取已有地址对象的接口；节选也没有给出可编码为稳定引用的输入输出 Schema，因此不声明 `address` 对象。
- `music-track`：与本上游包裹跟踪、承运商目录无关，无接口证据。
- 没有声明 `collection` 类型；承运商目录通过 `carrier` 精确读取和搜索候选使用，不把全量目录作为业务集合预取。

## 6. 部署与凭据

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 放入网关扩展目录，`entry` 指向 `index.mjs`。
2. 在网关环境变量中设置 `LASTSCANNED_AUTHORIZATION`，值为完整的 Authorization 头，例如 `Bearer <lastscanned API key>`。密钥可能是 `lsk_live_` 或 `lsk_pack_` 前缀；不要写进 YAML 或 README。
3. `gateway.yaml` 已把 `track_package` 和 `list_carriers` 分别绑定为 `search.sources` 下的独立 MCP 实例，均为 `adapter_only: true`，并全部列入 `extensions.lastscanned-package-container-tracki-10727880.mcp_sources`。
4. 上游还支持 OAuth 2.1 和匿名免费额度：文档称每个 IP 每天可无密钥查询 1 次，免费账户每天 3 个唯一运单号。若只做匿名验证，需要在不发送 Authorization 的环境中使用固定网关来源配置；当前交付的 YAML 预留了密钥头，正式运行应配置环境变量。
5. 所有对象只读，不调用批量、费率、地址校验或任何写工具。

## 7. 未实测与假设

- 未实际连接 `https://mcp.lastscanned.com/mcp`，未执行 `tools/list` 或 `tools/call`，因此没有凭据下的真实响应未验证。
- 示例运单号 `9400111899223197428490` 来自仓库公开指南；它是格式示例，当前是否仍可查询、是否已耗尽匿名额度均未知。
- 节选没有附各 MCP 工具的 `inputSchema` 和 `outputSchema`。实现依据工具名、工具说明以及文档中出现的字段 `trackingNumber`、`carrier`、`status`、`events` 编写，并假设 `track_package` 的单运单号参数名为 `tracking_number`、`list_carriers` 不需要参数。上线前应以实际 MCP Schema 校准；若字段名不同，需要同步修改入参或响应解析。
- `list_carriers` 返回数组或 `carriers`/`results`/`data` 包装的兼容逻辑未逐一实测；若上游返回其他包装，会抛出格式错误而不是猜测数据。
- 搜索的排序和召回上限是适配器内实现的过滤，不代表上游搜索质量；匿名或免费额度是否覆盖目录检索未验证。
