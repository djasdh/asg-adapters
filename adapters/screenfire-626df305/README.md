# ScreenFire 单源适配器（screenfire-626df305）

## 上游

- 上游服务：ScreenFire，MCP 注册名 `ai.screenfire/screenfire`，版本 1.0.0。
- 仓库：https://github.com/kalyanram23/screenfire-mcp
- 网站：https://screenfire.ai
- MCP 地址：`https://console.screenfire.ai/mcp`
- 传输方式：streamable HTTP。
- 上游文档列出的工具：`get_overview`、`get_screen`、`read_menu`、`put_screen_image`、`whoami`。

本适配器只读，只绑定并调用 `get_overview` 和 `read_menu`。`put_screen_image` 会修改屏幕内容，未绑定也未调用。`get_screen` 的入参名称在节选材料中没有给出，因此未猜测调用；屏幕信息来自 `get_overview`。`whoami` 未单独暴露。

## 凭据与授权要求

- ScreenFire 使用 OAuth，在自己的页面完成登录，并要求账号拥有已开通 Pro 或 Business 套餐的业务。
- 每次连接只对应登录时选中的一个业务；要访问第二个业务需要另建连接并选择该业务。
- `gateway.yaml` 中的 `Authorization` 仅使用环境变量占位 `env:SCREENFIRE_AUTHORIZATION`，文件中没有实际凭据。
- 如果网关本身支持远端 OAuth，请按网关文档对 `https://console.screenfire.ai/mcp` 完成 OAuth 授权，并可移除静态 `headers`。如果网关只能发送静态请求头，需要先完成 OAuth，再把得到的完整 Authorization 头值放入 `SCREENFIRE_AUTHORIZATION`，并自行处理令牌刷新与过期。
- 未授权或令牌失效时，适配器会把上游的鉴权错误映射为 `OBJECT_AUTH_REQUIRED`。

## 对象与定位

- `overview=current`：调用 `get_overview`，返回当前门店概览；链接到完整菜单。
- `menu=all`：调用 `read_menu`，返回 collection，每个条目是指向具体商品的引用记录。
- `product=<编码键>`：键由 `encodeURIComponent(JSON.stringify([分类名, 商品名]))` 生成，可从 `menu=all` 的条目直接取得。解析时重新调用 `read_menu` 并按分类与名称匹配，不依赖之前的搜索结果或会话。
- `screen=<编码标识>`：标识取自概览响应中屏幕的 `id`、`screenId`、`name` 或 `title`。解析时重新调用 `get_overview` 并按该标识匹配。
- 价格、库存/可售状态、描述、标签和徽章是商品的行内字段，没有独立地址。图像方面，材料中唯一涉及图片的工具是写入操作 `put_screen_image`，没有可查证的只读图片接口，因此未声明 image 对象。
- manifest 中 product 与 screen 的 examples 仅展示引用编码格式；实际可解析的引用应从 `menu=all` 或 `overview=current` 的实时结果中获取。

## 搜索

搜索入口 `gateway.search:screenfire-626df305` 每次实际调用 `read_menu`，在商品名称、分类、描述、标签和徽章中做不区分大小写的包含匹配，最多返回 `recallLimit` 条（默认 10，上限 50），每条结果是可再次解析的 `product` 引用。结果文本压成单行。上游失败时返回 `{ok:false, error:{kind:'api', message}}`。

## 部署

1. 将 `index.mjs`、`asg-extension.json` 与网关配置一起部署，扩展 ID 为 `screenfire-626df305`。
2. 将 `gateway.yaml` 合并到网关配置，确认 `extensions.screenfire-626df305.mcp_sources` 引用了两个源实例。
3. 配置 ScreenFire 授权：完成 OAuth 后按网关能力设置 `SCREENFIRE_AUTHORIZATION`，或启用网关的远端 OAuth 支持。
4. 无需 npm 包或其他依赖；入口为单文件 ESM，只通过 `ctx.mcp.call` 访问上游。

## 未实测情况

编写时没有可用的 ScreenFire 账号、OAuth 令牌或真实门店数据，因此未对上游地址做联网调用，未验证实际响应字段、分页能力、限流行为以及静态 Authorization 头能否被上游接受。实现依据仅为注册信息与 README 中列出的工具说明：对 `read_menu` 响应兼容 `categories`、`menu`、顶层数组和扁平 `items` 等常见承载方式，对 `get_overview` 的屏幕列表读取 `screens` 数组；若真实响应结构与这些字段不同，需要按实际响应调整解析。未验证 OAuth 流程与网关的集成方式。
