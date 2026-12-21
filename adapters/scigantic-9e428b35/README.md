# scigantic-9e428b35

Scigantic 科学数据目录的单源适配器，适配器 ID 为 `scigantic-9e428b35`，与上游平台身份 `com.scigantic/mcp`、`Scigantic` 分开。

## 上游与地址

- 上游：Scigantic 公开科学数据目录，仓库 `Scigantic/scigantic-mcp`，目录站点 `https://scigantic.com`。
- 使用的上游 MCP 地址：`https://api.scigantic.com/mcp`，协议为 Streamable HTTP。
- 仓库登记版本为 `0.3.2`；远程托管服务无需安装即可访问，README 同时说明该远程服务提供只读工具。
- 适配器只调用公开只读工具：`search_archives`、`get_archive`、`get_schema_card`。不调用写操作，也不调用未在证据中说明输入输出结构的额外工具。

## 对象与搜索

- `scigantic-9e428b35@dataset=<档案 UUID>`：读取一个数据档案的完整元数据，并关联其 Schema Card。
- `scigantic-9e428b35@schema=<档案 UUID>`：读取该档案的 Schema Card，并反向关联数据集档案。
- 搜索入口 `gateway.search:scigantic-9e428b35`：调用 `search_archives`，从上游文本结果中提取档案 UUID，并返回 `dataset` 引用。
- 已知 UUID 可直接冷启动 `resolve`，不依赖先前的搜索、工具列表或会话。
- 未声明 `file` 对象：现有证据没有给出可独立寻址的文件 ID 或按文件读取的工具，因此不猜测文件地址，文件相关信息保留在 Schema Card 中。

示例 UUID 来自上游 README：`e3d9a7c0-1f2b-4a6d-9c8e-2b7f4a1c6e05`（EMPIAR）和 `97a98fc5-e6f9-555c-a22f-f2b548775f14`（ChEMBL 37）。

## 部署

网关按 `gateway.yaml` 为三个原生工具分别建立 MCP 源，并全部绑定到 `scigantic-9e428b35` 的 `mcp_sources`。远程传输直接指向 `https://api.scigantic.com/mcp`，超时设为 30 秒。若部署环境不能访问该远程地址，可改用上游发布的 stdio 包，但需相应调整传输配置并自行确认 Python/uvx 环境。

## 凭据要求

无需账号、API Key 或请求头。托管远程服务和证据中列出的只读工具均为公开访问。配置中没有实际凭据。

## 未实测与注意事项

- 本次未在真实网络中执行上游调用；对象可读性依据上游 README 和 MCP 登记信息判断。
- `get_archive` 和 `get_schema_card` 的结构化响应形态未由证据完整给出，适配器兼容 `structuredContent` 对象/数组以及纯文本响应；若上游改变响应结构，返回内容会原样保留在 `metadata` 或 `card` 中。
- 搜索解析依赖 README 展示的 `编号. 标题 [id: UUID]` 文本格式；上游若调整该文本布局，搜索可能无法提取引用。
- 上游目录内容和搜索排序会动态变化；示例中的两个 UUID 是文档给出的已知档案，不等同于实时可用性保证。
- 未验证上游限流、地区可达性及 Schema Card 的实际内容完整性。错误响应中的“未找到”和鉴权类信息会被映射为相应对象错误码，其他上游错误按通用上游错误返回。
