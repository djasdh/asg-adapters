# Cloudinary Video 适配器

## 上游与身份

- 适配器 ID：`cloudinary-video-f9afd3c8`
- 平台：`cloudinary`
- 上游名称：Cloudinary Video（`com.cloudinary/video-mcp`）
- 上游仓库：https://github.com/cloudinary/video-mcp
- npm 包：`@cloudinary/video-mcp@0.2.0`
- 远端 MCP 地址：https://video.mcp.cloudinary.com/mcp
- 固定修订：`0fbcbce384135ebc830e4ca4d7f491121f1f0e53`

平台身份 `cloudinary` 与适配器身份 `cloudinary-video-f9afd3c8` 分开；对象引用统一使用适配器 ID 作为命名空间前缀。

## 对象与地址

| 类型 | 引用格式 | 说明 |
| --- | --- | --- |
| `video` | `cloudinary-video-f9afd3c8@video=<public_id>` | Cloudinary 视频资源 |
| `image` | `cloudinary-video-f9afd3c8@image=<public_id>` | Cloudinary 图片资源 |
| `transcript` | `cloudinary-video-f9afd3c8@transcript=<id>` | 视频文字记录或文字稿元素 |

`public_id` 允许 Cloudinary 常见的字母、数字、点、下划线、连字符和目录斜杠；`transcript` 标识允许字母、数字、点、下划线、连字符和冒号。引用无效时返回 `OBJECT_INVALID_REF`，上游认证失败时返回 `OBJECT_AUTH_REQUIRED`，其他上游失败返回 `OBJECT_UPSTREAM_ERROR` 或 `OBJECT_INVALID_RESPONSE`。

## 部署与凭据

网关使用远端 HTTP 传输，需在运行环境中设置以下变量，文件中只写 `env:` 占位，不包含实际凭据：

- `CLOUDINARY_CLOUD_NAME`：Cloudinary 产品环境 cloud name
- `CLOUDINARY_API_KEY`：Cloudinary API Key
- `CLOUDINARY_API_SECRET`：Cloudinary API Secret

这三个请求头均为远端服务所需，因此读取任何对象都需要有效的 Cloudinary 凭据，无法无凭据读取。若改用 npm 包通过 stdio 部署，需安装 Node.js 20.19.0 或更高版本，并同样提供上述三个变量；本适配器当前配置采用远端方式。

## 已知边界与未实测

- 本次没有可用的 Cloudinary 凭据，三个对象均未对真实账户做调用验证，成功路径、错误文本和实际返回字段均未实测。
- 提供的节选只有包信息、远端地址、认证头和对象类别，未包含上游工具清单及输入、输出 Schema。当前将三个对象分别绑定到 `get_video`、`get_image`、`get_transcript`，视频和图片使用 `public_id` 参数，文字记录使用 `id` 参数；这些名称和参数是依据对象能力作出的最小映射，不是已实测确认的接口契约。
- 未发现可验证的搜索工具或公开检索接口，因此未声明 `search` 能力，也未提供 `engine`，仅支持通过已知对象引用直接读取。
- 适配器只读，不调用创建、上传、更新、删除、启动或停止等写操作。
- 返回数据直接来自上游对象结果，不推测或补充上游未返回的业务字段，因此当前对象结果不附带关联 `links`。
- 若上游实际工具名或参数名与上述映射不同，需要同步修改 `gateway.yaml` 中的 `tool` 与 `index.mjs` 中的 `SPEC`，再以真实凭据验证。
