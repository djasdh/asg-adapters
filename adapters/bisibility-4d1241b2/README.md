# bisibility 单源适配器

- 适配器 ID：`bisibility-4d1241b2`
- 上游：bisibility MCP，仓库 `CorgiCorner/bisibility-mcp`，npm 包 `@bisibility/mcp@0.22.0`
- 上游地址：仓库记录 `https://bisibility.com/api/mcp`；本适配器通过 stdio 启动官方 npm 包，默认使用其 API v1 根地址
- 部署方式：`npx -y @bisibility/mcp@0.22.0`，由网关按需启动，并设置 `BISIBILITY_MCP_READ_ONLY=1` 仅暴露只读工具
- 凭据要求：必须提供 `BISIBILITY_API_KEY`，可为项目 API Key（`bsb_key_live_...`）或个人访问令牌（`bsb_pat_live_...`）；可选 `BISIBILITY_PROJECT_ID` 仅作为上游部分工具的默认项目选择。配置中只使用 `env:BISIBILITY_API_KEY` 占位，不包含实际凭据
- 权限条件：项目列表与项目详情依赖该凭据对目标项目具有读取权限；缺少凭据或无权限时返回 `OBJECT_AUTH_REQUIRED`
- 已实现对象：
  - `project`：地址 `bisibility-4d1241b2@project=<prj_...>`，调用上游 `get_project`
  - `project-list`：地址 `bisibility-4d1241b2@projects`，调用上游 `list_projects`，集合项为可再次解析的项目引用
- 未实现搜索：现有材料未给出可验证的关键词搜索接口及参数结构，因此不声明 `provides: ["search"]`
- 未实现 `music-track`：任务元数据虽列出该名称，但提供的 README、源码节选和 schema 摘录中没有对应的上游工具或响应结构；为避免猜测接口，不将其暴露为适配器对象
- 未实测：当前环境没有 `BISIBILITY_API_KEY`，未对线上项目列表和项目详情进行真实调用；实现仅依据仓库中的工具名、环境变量说明和项目 ID 格式约束编写
- 上游项目 ID 必须符合 `prj_` 加 24 位小写字母或数字的格式；格式不符的引用会返回 `OBJECT_INVALID_REF`
- 上游未找到对象时返回 `OBJECT_NOT_FOUND`；其他上游错误返回 `UPSTREAM_ERROR`，错误消息保留上游文本供排查
