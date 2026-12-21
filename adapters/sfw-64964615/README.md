# SFW API 适配器（sfw-64964615）

## 上游

- 平台：SFW API，MCP 服务名 `dev.sfwapi/mcp`，服务包版本 `0.1.2`。
- 仓库：<https://github.com/sfwbot/sfwapi-mcp>。
- 远端地址：`https://api.sfwapi.dev/mcp`，Streamable HTTP。
- 固定 npm 包：`@sfwapi/mcp@0.1.2`。
- 适配器身份：`sfw-64964615`，与平台名分开；网关切片的扩展键为 `sfw-64964615`。

本适配器只读，仅绑定官方托管端点中存在的 `analyze_url` 和 `get_account`。`analyze_file` 读取本机文件路径，无法作为可跨服务寻址的对象，且托管端点不提供该工具，因此未接入。

## 对象与地址

地址格式为 `sfw-64964615@<对象地址>`。媒体 URL 直接写在等号后，不需要 URL 编码，但不能包含空白字符。

| 类型 | 地址 | 上游工具 | 数据说明 |
|---|---|---|---|
| `image` | `image=<公开 HTTP(S) 图片 URL>` | `analyze_url` | 内容级别 0-3、各档 0-100 评分、绘制内容与成人物品标记、额度用量 |
| `gif` | `gif=<公开 HTTP(S) GIF URL>` | `analyze_url` | 抽样帧后的整体检测结果、分析帧数与额度用量 |
| `video` | `video=<公开 HTTP(S) 视频 URL>` | `analyze_url` | 抽样帧后的整体检测结果、分析帧数与额度用量 |
| `account` | `account=me` | `get_account` | 当前账户的套餐、限额、余额和当月用量 |

媒体对象是按输入 URL 即时计算的分析结果，不是上游保存的资源；适配器不会生成、缓存或猜测上游 ID。解析时会校验上游返回的媒体类型与地址声明一致，例如 `image=` 地址只接受上游识别为图片的结果。

示例地址：

- `sfw-64964615@image=https://sfwapi.dev/icons/192.png`
- `sfw-64964615@gif=https://upload.wikimedia.org/wikipedia/commons/2/2c/Rotating_earth_%28large%29.gif`
- `sfw-64964615@video=https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerBlazes.mp4`
- `sfw-64964615@account=me`

这些示例中的媒体 URL 来自上游公开资料或常见公开样例；适配器未使用密钥实际调用验证它们能否被上游下载和分析。

## 部署

`gateway.yaml` 使用官方托管端点，为每个上游工具分别建立一个 `mcp` 实例：

- `sfw_analyze_url` → `analyze_url`
- `sfw_get_account` → `get_account`

部署前设置环境变量：

```text
SFWAPI_AUTHORIZATION=Bearer <SFW API 密钥>
```

该变量必须包含 `Bearer ` 前缀和完整密钥；网关通过 `env:SFWAPI_AUTHORIZATION` 填入 `Authorization` 请求头。配置文件中没有实际凭据。托管端点不绑定本地 npm 子进程；如改用 stdio，需要使用 `npx -y @sfwapi/mcp@0.1.2`，并通过 `SFWAPI_API_KEY` 提供不带 `Bearer ` 前缀的密钥。

当前未接入搜索，也没有提供 `search` 搜索引擎；`get_account` 和 `analyze_url` 都不是全文检索或列表接口。

## 凭据与额度

所有对象都需要 SFW API 密钥，包括 `account=me`。没有可在无凭据情况下成功读取的上游对象；公开可访问的媒体 URL 本身仍需要密钥才能提交分析。注册免费密钥的入口为 <https://sfwapi.dev/console>。按上游说明，每月有 500 个免费额度，图片每次分析消耗 1 个额度，GIF 或视频每个分析帧消耗 1 个额度，失败调用不扣额度。

密钥缺失、失效或权限不足时，适配器会返回 `OBJECT_AUTH_REQUIRED`；其他上游失败返回 `OBJECT_UNAVAILABLE`；地址格式错误或媒体类型与响应不符返回 `OBJECT_INVALID_REF`。

## 未实测情况

编写环境没有 SFW API 密钥，因此没有进行真实联调，也没有验证示例媒体 URL 的可下载性与分析结果。实现依据为上游注册信息、README、`package.json` 和 `src/tools.ts` 中可见的工具说明及响应字段。`get_account` 的结构按同一文件中 `AccountSchema` 的字段（`tier`、`limits`、`balance`、`month`）校验；若线上工具返回不同的包装结构，需要按实际响应调整。未接入写操作，也未假设存在搜索、列表或删除能力。
