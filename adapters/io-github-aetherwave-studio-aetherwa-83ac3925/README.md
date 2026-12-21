# AetherWave Studio 只读适配器

## 上游

- 上游服务：AetherWave Studio
- MCP 仓库：`AetherWave-Studio/aetherwave-mcp`
- 官方远端端点：`https://mcp.aetherwavestudio.com/mcp`
- npm 包：`@aetherwave-studio/mcp`
- 本适配器固定使用 registry 元数据中的版本 `0.5.7`。节选里的 `package.json` 显示了 `0.5.9`，两者不一致，因此没有改用 `0.5.9`。

## 地址与对象

本适配器只暴露文档中明确存在、无需猜测输入参数或结果中 ID 的只读对象。

| 地址 | 对象类型 | 上游工具 | 用途 |
| --- | --- | --- | --- |
| `aetherwave@catalog=image_models` | `catalog` | `aetherwave_list_image_models` | 列出图片模型及其费用、速度、图生图支持信息 |
| `aetherwave@catalog=video_models` | `catalog` | `aetherwave_list_video_models` | 列出视频模型及其费用、时长、分辨率信息 |
| `aetherwave@catalog=master_presets` | `catalog` | `aetherwave_list_master_presets` | 列出母带预设及目标响度、标签、说明 |
| `aetherwave@catalog=characters` | `catalog` | `aetherwave_list_characters` | 列出当前账户保存的角色及其参考包、声音、人格 |
| `aetherwave@account=default` | `account` | `aetherwave_balance` | 读取当前账户的积分余额和套餐 |

这些地址均可作为冷启动 ref 直接解析，不依赖之前的搜索、工具列表或会话。适配器把上游返回的结构化内容原样放在 `data` 中，不编造媒体 ID、下载链接或分页信息。

## 凭据要求

上游需要 `AETHERWAVE_API_KEY`，密钥以 `aw_live_` 开头，可在 `https://aetherwavestudio.com/developers` 获取。没有凭据时上述对象都无法读取；本适配器没有无凭据可成功执行的示例。若上游返回鉴权错误，会转换为 `OBJECT_AUTH_REQUIRED`。

`gateway.yaml` 只使用 `env:AETHERWAVE_API_KEY` 占位，不包含真实凭据。部署环境需要提供同名环境变量。

## 部署方式

`gateway.yaml` 采用文档给出的 stdio 启动方式：

```bash
npx -y @aetherwave-studio/mcp@0.5.7
```

每个原生工具单独绑定一个 MCP 实例，全部归入扩展键 `aetherwave_studio_83ac3925` 的 `mcp_sources`。超时设为 60 秒，用于覆盖首次通过 npx 启动和拉取包的时间。

文档还列出了 Streamable HTTP 端点 `https://mcp.aetherwavestudio.com/mcp`，但节选没有给出该端点的鉴权头格式，因此这里没有据此猜测 `Authorization` 配置。

## 搜索能力

本适配器不提供 `search`。节选没有给出可搜索的业务对象集合及其稳定 ID 规则，缺少可靠的检索 ref 生成依据，因此没有把列表工具包装成搜索能力。

## 覆盖范围与未实测说明

- 下列能力已在文档中确认存在，但未在本环境中联网实测：积分余额、图片模型目录、视频模型目录、母带预设目录、已保存角色列表。
- 未暴露音频、图片、视频生成结果或图库作品的独立对象。原因是节选没有给出图库列表工具的准确名称，也没有给出作品、任务或模型条目的稳定 ID 字段和完整响应 Schema；直接按 README 的概述拼接参数会产生猜测接口和伪造 ID 的风险。
- 生成、编辑、删除、上传等写操作均未实现，本适配器只读。
- 错误处理会把上游工具错误转换为 ASG 错误码，不会把错误文本当作业务对象返回。上游文本若不是 JSON，也会被判定为无效响应。
- 响应结构依赖上游的 `structuredContent` 或文本 JSON；由于没有实际调用，具体字段形状未验证，因此 manifest 中 schema 保持开放。
- 没有实现翻页或关联 `links`，因为已知工具和节选没有提供足够的分页游标、条目引用或关联字段。
