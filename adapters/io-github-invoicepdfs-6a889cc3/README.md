# InvoicePDFs 适配器

## 上游与地址

- 上游仓库：`invoicepdfs/invoicepdfs-mcp`，固定版本 `@invoicepdfs/mcp@0.1.11`。
- 上游 npm 包：`@invoicepdfs/mcp@0.1.11`，stdio 传输，启动命令为 `npx -y @invoicepdfs/mcp@0.1.11`。
- 上游远端服务：`https://invoicepdfs.com/mcp`（Streamable HTTP，需 `Authorization: Bearer <API Key>`）。只读入口为 `https://invoicepdfs.com/mcp/readonly`。
- 适配器对象地址：`io-github-invoicepdfs-6a889cc3@document=<id>`，用于按 ID 读取单份商业文档。

## 对象范围

- `document`：票据、报价单、收据、采购订单等商业文档的统一可寻址对象。适配器读取后返回真实文档数据。
- 未单独声明 `order`、`pdf`、`price`：依据所给材料，采购订单属于商业文档的类型，PDF 是文档的渲染产物，价格是文档行项目数据；材料中没有证据表明它们各自具有独立、可冷启动读取的上游接口，因此不生成无法验证的引用。
- 未提供搜索能力：节选材料没有给出列表操作及查询参数、响应结构，无法在不猜测上游接口的前提下实现搜索。

## 部署

- `gateway.yaml` 通过 npx 启动固定版本的上游 stdio MCP，仅绑定只读原生工具 `documents_read`，并设置 `INVOICEPDFS_READ_ONLY=1`，适配器本身也只会调用读操作。
- 如果改用远端 MCP，可将传输改为 Streamable HTTP，并把 `Authorization` 设为 `env:INVOICEPDFS_API_KEY` 占位；不要把真实密钥写入配置文件。
- 上游包需要 Node.js 18 或更高版本。

## 凭据要求

- 必须设置环境变量 `INVOICEPDFS_API_KEY`，密钥在 `https://invoicepdfs.com` 创建。
- 该密钥不做权限范围限制，可执行账号允许的全部操作；适配器只调用只读工具，但仍建议在网关侧限制调用范围或直接使用只读远端入口。
- 不需要其他凭据；`INVOICEPDFS_BASE_URL` 仅用于指向本地或自定义 API 主机，默认不设置。

## 未实测说明

- 当前环境没有可用的 InvoicePDFs API Key，未对真实上游执行调用验证。
- 所给节选未包含 `manifest.json`、`openapi.json` 或具体工具描述中的操作名与字段名。实现依据 README 所述约定“`documents_read` 接收 `action` 与 `params`”，将读取文档的操作名写为 `get`、参数字段写为 `id`；若实际工具描述中的操作名或字段不同，需要按上游工具描述调整 `index.mjs` 中的 `READ_ACTION` 和调用参数后再使用。
- 响应解析兼容 `structuredContent` 与文本 JSON，并对缺少标识字段或空数据的情况报错，不会把工具错误当作文档返回。
