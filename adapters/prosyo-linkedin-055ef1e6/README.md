# prosyo-linkedin-055ef1e6

Prosyo LinkedIn 外联工作台的只读 ASG 单源适配器。适配器身份是 `prosyo-linkedin-055ef1e6`；上游平台是 Prosyo 托管的远程 MCP 服务 `https://app.prosyo.com/ai`，两者分开标识。

本适配器只暴露业务读取对象，不执行发送、启动、暂停、添加线索、研究、解锁、批准卡片等写操作，也不把上游工具逐个照搬为业务能力。所有上游调用都是 `docs/tools.md` 中未标记审批手势的读取工具。

## 业务能力

所有对象都是一次读取返回一个业务快照或一页业务集合。地址由适配器前缀加对象路径组成，`resolve` 只接受下表列出的固定路径。

| 对象 type | 业务输入（地址） | 业务输出 | 上游只读工具 | 必要的中间转换 |
|---|---|---|---|---|
| `overview` | `prosyo-linkedin-055ef1e6@overview=current` | 当前工作区概览：运行中的活动、回复、未读会话、额度与账号健康 | `get_overview` | 无参数调用；优先读取 `structuredContent`，否则解析第一个文本结果中的 JSON；原样返回对象 |
| `campaigns` | `prosyo-linkedin-055ef1e6@campaigns=all` | 可访问的外联活动列表及表现 | `list_campaigns` | 无参数调用；按上述规则解析；原样返回活动集合 |
| `inbox_stats` | `prosyo-linkedin-055ef1e6@inbox_stats=current` | 按活动统计的回复率，以及按标签分组的待回复数量 | `get_inbox_stats` | 无参数调用；按上述规则解析；原样返回统计对象 |
| `intent_leads` | `prosyo-linkedin-055ef1e6@intent_leads=all` | 显示购买信号的线索列表，含意向分、匹配分和时机说明 | `list_intent_leads` | 无参数调用；按上述规则解析；原样返回线索集合 |
| `prospect_lists` | `prosyo-linkedin-055ef1e6@prospect_lists=all` | 工作区中的潜在客户名单 | `list_lists` | 无参数调用；按上述规则解析；原样返回名单集合 |
| `workspaces` | `prosyo-linkedin-055ef1e6@workspaces=all` | 当前账号可进入的客户工作区 | `list_workspaces` | 无参数调用；按上述规则解析；原样返回工作区集合 |

说明：

- 这些对象没有从列表行生成独立的 `ref`，也不生成 `links`。列表数据作为专用对象的 `data` 内嵌返回，避免产生无法冷启动解析的引用。
- 上游若以数组返回，适配器包装为 `{ "items": [...] }`；若以标量返回，包装为 `{ "value": ... }`；对象原样返回。
- 上游工具错误被映射为 `OBJECT_AUTH_REQUIRED`、`OBJECT_NOT_FOUND` 或 `OBJECT_READ_FAILED`；未知地址抛出 `OBJECT_INVALID_REF`。
- 未声明 `search_engines`，也未导出 `engine`。材料只给出了搜索类工具的用途，没有给出 `search_prospects`、`list_inbox` 等工具的入参名、分页参数和返回结构，无法在不猜测上游接口的前提下实现可靠的候选搜索与对象定位。
- 已知 ref 可以冷启动读取，不依赖之前的搜索、工具列表、会话或对话。对象本身不预取关联的收件箱会话、线索详情或活动详情。

## 部署

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 和本说明放入同一扩展包。
2. 将 `gateway.yaml` 合并进网关配置。`search.sources` 中为每个原生只读工具各建一个独立、私有的 `mcp` 绑定，均设置 `adapter_only: true`。
3. `extensions` 的键严格使用 manifest 的 adapterId `prosyo-linkedin-055ef1e6`，`mcp_sources` 与上述六个源一一对应。
4. 上游是 Streamable HTTP 远程服务，且使用浏览器 OAuth 登录。网关片段采用上游文档为本地 stdio 客户端给出的桥接方式：`npx -y mcp-remote https://app.prosyo.com/ai`。首次连接时需要在可打开浏览器的环境完成 Prosyo 登录授权。
5. 每个原生工具绑定都会启动一个 `mcp-remote` 进程；它们指向同一地址。是否共享令牌缓存、是否需要为每个实例重复登录，取决于网关对 stdio 实例的管理方式和 `mcp-remote` 的缓存位置，部署时应预留首次授权时间。
6. 若网关原生支持带 OAuth 的远程 MCP，可将各 `transport` 改为远程 HTTP 并沿用上游地址，但本包没有把未在契约中给出的 OAuth 配置写成猜测字段。

## 凭据要求

- 需要一个 Prosyo 账号，并在 Prosyo 中连接 LinkedIn 账号；如需读取邮件相关统计，还应按 Prosyo 要求连接邮箱。
- 认证方式为 OAuth 浏览器登录，没有 API key，也不需要 `Authorization` 环境变量。
- 只读权限即可读取本包对象；被授权为只读成员的账号仍可读取，但不能执行写操作，本适配器也不提供写操作。
- 工作区数据隔离由 Prosyo 账号权限决定。多客户场景可先读取 `workspaces`，再在 Prosyo 中切换或使用对应工作区授权；本包不猜测切换工作区的参数。
- 本仓库和本适配器不包含任何实际凭据、令牌或账号信息。

## 未实测情况

- 交付前未对 `https://app.prosyo.com/ai` 进行在线调用，未验证 OAuth 流程、工具实际入参和返回字段；实现依据仅为上游仓库中的 `server.json`、`README.md`、`docs/tools.md`、`docs/clients.md`、`docs/faq.md` 和插件清单。
- 六个读取工具在文档中均未标注审批要求，且描述为“读取即时完成”，因此按无参数只读调用实现。上游是否要求分页参数、工作区参数或返回包装字段，材料没有给出 Schema，需在真实账号下实测确认。
- `mcp-remote` 是上游文档推荐的开源桥接工具，但文档未固定版本号；本包按文档写成 `npx -y mcp-remote`，未锁定版本，生产部署前应确认可用版本和网络访问条件。
- 所有示例地址都需要有效的 Prosyo OAuth 授权才能读取；上游没有公开的动态数据接口，因此没有提供无凭据可成功读取的示例。
- 未实现搜索入口、分页翻页、独立对象详情、写操作与审批卡片；这些能力在材料中缺少可据以安全实现的参数或属于需要人工批准的写操作。
