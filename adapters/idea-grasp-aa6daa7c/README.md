# Idea Grasp 适配器（idea-grasp-aa6daa7c）

## 上游与地址

- 上游：Idea Grasp（`io.github.ideagrasp/idea-grasp`）
- 仓库：`ideagrasp/idea-grasp-marketplace`，固定修订 `b0b2d83e71315303a1f7da47f3ba9747fe9f57c1`
- 远端 MCP：`https://app.ideagrasp.io/mcp`
- 传输：Streamable HTTP
- 服务定位：面向视频、商品图、语音克隆、音乐和字幕等场景的 AI 创作工具集

## 当前能力边界

当前版本**未启用任何业务对象，也未提供搜索入口**：

- `objects` 为空，`provides` 为空。
- `resolve` 对任何地址都返回 `OBJECT_INVALID_REF`，不会调用上游，也不会返回伪造数据。
- `gateway.yaml` 只保留了文档中明确出现的 `search_assets` 原生工具绑定，供后续补充实现后使用；当前适配器不会调用它。

未启用 `image`、`model`、`product`、`subtitle`、`video` 的原因不是这些类型没有业务意义，而是现有证据不足：

1. 材料只给出了服务描述和 README 节选，没有 `tools/list` 结果或任何工具的 JSON Schema。
2. 节选虽然提到 `search_assets`、`create_budget_project`、`assign_to_budget_project`、`update_asset` 等名称，但没有参数名、必填项、返回字段、错误结构或分页约定。
3. 不知道资产 ID 的格式、资产类型字段、模型列表的读取方式，也没有可用于 `resolve` 的冷启动查询工具。
4. 因此无法验证 `search_assets` 的调用参数与结果字段，也无法从结果中可靠生成可再次解析的 `idea-grasp-aa6daa7c@...` 引用。猜测接口会违反“仅根据已知文档和 Schema 实现”的要求。

`update_asset`、`create_budget_project`、`assign_to_budget_project` 属于写操作，本适配器按只读要求不会使用。

## 部署

上游是远端 MCP，不需要本地安装包或 stdio 进程。`gateway.yaml` 已把 `search_assets` 绑定为网关源 `idea_grasp_search_assets`，并在扩展 `idea_grasp_aa6daa7c` 中登记。部署时需由网关加载该配置，并确保环境变量可用。

注意：当前绑定只是配置层预留，适配器尚未实现对该源的调用。

## 凭据要求

- 上游是需要登录或授权的托管 MCP 服务，公开材料中的 OAuth 标识表明通常需要授权访问；没有可用凭据时不能假定工具可调用。
- `gateway.yaml` 使用静态请求头占位 `Authorization: "env:IDEA_GRASP_ACCESS_TOKEN"`，环境中需要提供可用的访问令牌。
- 文件不包含任何实际凭据，也不生成、刷新或保存令牌。
- 上游是否接受长期静态 Bearer 令牌、令牌如何获取与刷新、所需 scope、请求头格式以及未授权时的具体错误，现有材料均未说明，均未实测。

## 未实测情况

本次交付没有访问网络，也没有调用上游 MCP。以下内容均未验证：

- `search_assets` 是否可被当前账号调用。
- `search_assets` 的实际参数和返回结构。
- 上游工具列表、各对象读取方式、ID 格式、分页和错误码。
- 环境变量中的令牌能否通过上述 Authorization 头完成鉴权。
- 模型、商品、字幕等对象是否存在可独立寻址的只读查询能力。

## 后续实现所需材料

需要补充至少一种上游只读工具的实际 Schema 与响应样例，例如：

- `search_assets` 的 `inputSchema`，以及包含资产 ID、类型、标题、时间和分页信息的响应样例；
- 或按 ID 读取单个资产、列出模型和读取字幕记录的工具 Schema 与响应样例。

拿到这些证据后，才能为对应类型补充真实可用的 `examples`、地址格式、解析逻辑和关联关系，并决定是否启用搜索入口。
