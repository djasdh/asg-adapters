# vidtidy-video-0cd26f85

VidTidy 净影视频解析与文案提取适配器。仅处理用户自有或已获授权的视频内容，不用于去除他人水印、搬运等侵权用途。

## 上游与地址

- 上游项目：VidTidy Video Tools，仓库 `langgoo5249-a11y/vidtidy-mcp`，包名 `vidtidy-mcp`。
- 远程 MCP 地址：`https://mcp.vidtidy.cn/mcp`，协议为 Streamable HTTP。
- 官网与 API 开放平台：`https://vidtidy.cn`。
- 部署方式：不安装本地 npm 包，直接通过远程 HTTPS 访问。`gateway.yaml` 为 `parse_video_link` 和 `extract_transcript` 各绑定一个 MCP source。

## 凭据与付费确认

- 所有实际读取视频数据的调用都需要 VidTidy API Key。网关通过环境变量 `VIDTIDY_API_KEY` 注入请求头 `X-API-KEY`，本适配器不读取也不保存密钥。密钥需在 `https://vidtidy.cn` 的 API 开放平台创建。
- 两个上游工具均为付费工具。按材料中 2026-12-14 核对的参考价：链接解析约 0.015 元/次，文案提取约 0.15 元/次；实际扣费以服务端返回的 `cost` 为准，失败自动退回。
- 上游要求先向用户说明费用并取得同意，调用时传 `confirm=true`。适配器不会在默认配置下直接提交付费调用；只有临时设置环境变量 `VIDTIDY_PAID_CONFIRM=1` 才会向上游传 `confirm=true`。请在向用户说明费用并获得本次明确同意后才设置，调用完成后取消该变量，避免后续自动扣费。
- 未设置 `VIDTIDY_PAID_CONFIRM=1` 时返回 `OBJECT_CONFIRM_REQUIRED`。API Key 无效返回 `OBJECT_AUTH_REQUIRED`，余额不足返回 `OBJECT_PAYMENT_REQUIRED`，限流返回 `OBJECT_RATE_LIMITED`，超时返回 `OBJECT_TIMEOUT`。

## 对象

| 对象 | ref 形式 | 上游工具 | 数据与费用 |
| --- | --- | --- | --- |
| `video` | `vidtidy-video-0cd26f85@video=<encodeURIComponent(视频链接或分享文案)>` | `parse_video_link` | 返回标题、作者、视频直链、封面、时长、平台、费用、余额和原始数据；约 0.015 元/次 |
| `transcript` | `vidtidy-video-0cd26f85@transcript=<encodeURIComponent(视频链接或分享文案)>` | `extract_transcript` | 返回提取出的文案或字幕文本，可能含分段、语言、费用、余额和原始数据；约 0.15 元/次 |

`encodeURIComponent` 对完整分享链接或分享文案编码即可，不需要手工先抽取 URL；上游会从入参中提取链接。地址最外层只需编码一次，不要重复编码。

示例仅用于展示地址格式：

- `vidtidy-video-0cd26f85@video=https%3A%2F%2Fwww.youtube.com%2Fwatch%3Fv%3Daqz-KE-bpKQ`
- `vidtidy-video-0cd26f85@transcript=https%3A%2F%2Fwww.youtube.com%2Fwatch%3Fv%3Daqz-KE-bpKQ`

示例 URL 指向公开的 Big Buck Bunny 视频，用于格式说明，不代表上游当前一定支持该平台或该作品仍可访问。实际使用时请替换为用户自有或已获授权的视频链接或分享文案。

`video` 成功后可带 `links.transcript`，`transcript` 成功后可带 `links.video`，均复用同一输入链接。抓取这些关联引用会再次发起付费调用，仍需满足确认与余额条件；未抓取不会扣费。

## 未实现与未实测说明

- 未声明 `subtitle` 对象：材料只说明 `extract_transcript` 返回文案或字幕文本，没有给出独立字幕轨或时间轴对象的可靠字段。适配器不把同一份文案重复包装成 `subtitle`。
- 未声明搜索能力：上游没有可用的搜索工具，`provides` 为空，也没有虚构搜索样例。
- 未接入 `create_erase_task`、`create_enhance_task`、`get_upload_url`、`reverse_prompt`；前三者属于创建任务或上传类写操作，任务 ID 需由写操作产生，材料也未给出可验证的任务对象结构。`get_task` 虽然免费只读，但仅用于查询上述异步任务，没有可冷启动的已知任务 ID，因此未暴露。
- 实测情况：作者环境没有真实 VidTidy API Key，未实际调用远程 MCP，也未验证付费结果、余额或文案响应字段。`video` 的归一化依据材料中的 `src/server.js` 的 `normalizeParse` 字段整理；`transcript` 的响应结构未在材料中给出，适配器按常见文本、分段和嵌套 `data/raw` 字段做保守提取，提取不到文本时返回 `OBJECT_PARSE_FAILED`，不返回空壳对象。
- 材料中所有可用视频数据都需要 API Key 且为付费调用，没有可验证的无凭据公开动态数据示例。
