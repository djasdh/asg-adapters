# MangaGen 只读适配器

- 上游：`io.mangagen/mangagen`，仓库 `mangagen-io/mangagen-mcp`
- 上游服务地址：`https://api.mangagen.io/api/creator/mcp/`
- 平台：MangaGen
- 适配器 ID：`mangagen-script-to-manga-comics-and-f4df1edd`
- 服务类型：托管型 Streamable HTTP MCP，无需安装或启动本地进程
- 上游版本：`1.0.2`

## 已实现对象

当前只实现材料能够确认无需业务 ID 即可调用的两个只读对象：

| 对象 | 引用示例 | 上游工具 |
| --- | --- | --- |
| 账户积分余额 | `mangagen-script-to-manga-comics-and-f4df1edd@credit=me` | `get_credit_balance` |
| 媒体生成价格 | `mangagen-script-to-manga-comics-and-f4df1edd@pricing=default` | `get_media_pricing` |

两者都直接通过网关绑定的 MCP 实例调用上游，不依赖之前的搜索、会话或工具列表。返回数据原样保留在 `data` 中，未虚构字段。

## 未实现内容

材料只给出了工具名称和功能概述，没有提供漫画、章节、页面、动画片段等资源 ID 的格式、查询参数、返回结构或可用的真实示例 ID。因此没有声明 `comic`、`anime`、`video` 等不可靠对象，也没有实现搜索、资源列表、生成、编辑、上传、发布或任何写操作。`find_resources`、`get_resource` 等工具的调用 Schema 在材料中缺失，不能据此安全构造引用。

## 凭据与授权

上游使用 OAuth 2.1，并要求动态客户端注册；用户需要在自己的 MangaGen 账户中批准连接。部署时须提供环境变量 `MANGAGEN_AUTHORIZATION`，其值应为包含 `Bearer ` 前缀的有效访问令牌。仓库和本文件不包含任何实际凭据。

网关示例采用静态 `Authorization` 请求头，不负责完成 OAuth 登录、动态客户端注册或刷新令牌。若令牌过期或部署环境不能预置该请求头，读取会失败；此方式是否被网关和上游实际接受尚未验证。适配器在上游返回认证类错误时会抛出 `OBJECT_AUTH_REQUIRED`，其他上游错误不会被当成对象数据。

## 部署

将 `gateway.yaml` 中的两个 MCP 实例加入网关配置，并加载本适配器的 `index.mjs`。两个实例分别绑定一个只读原生工具，均为 `adapter_only`。无需 npm 包、stdio 命令或额外依赖。

## 实测情况

未进行联网实测：没有可用凭据，也没有运行中的网关环境。对象地址、工具无参数调用的假设以及静态 Bearer 头方案均仅依据所给材料推断；实际返回字段和错误文本可能不同。
