# carousel-social-image-generator-inst-6279258d

## 定位

本适配器把上游 Apify Actor「Carousel & Social Image Generator: Instagram, OG」包装为按 ref 读取的业务对象：输入一段轮播文案和品牌设定，触发上游生成，返回归一化后的图片、PDF 或完整生成结果。

上游是生成器，不是检索服务，因此本包 `provides` 为空，不导出 `gateway.search` 引擎，也不提供按关键词搜索候选的能力。业务能力只有三类对象读取：

- `article`：一次生成任务的结果汇总（源文案、品牌、图片列表、PDF）。
- `image`：该任务在指定平台、指定格式下的一张图片。
- `pdf`：该任务的轮播 PDF。

每次 `resolve` 都会实时调用上游，不预取 PDF，不预取其他平台图片，不缓存。

## 业务输入：ref 与 job

ref 由适配器 ID、对象类型和自包含的任务参数 `job` 组成，不依赖之前调用得到的内部 ID。

### job 编码

```
text=<encodeURIComponent(文案)>|brand=<encodeURIComponent(品牌)>[|platforms=<encodeURIComponent(逗号分隔平台)>][|format=<png|jpeg>]
```

- 字段顺序任意，不能重复，不能出现这四个以外的键。
- 所有值必须使用 `encodeURIComponent` 编码；字段之间用字面量 `|` 分隔，键和值之间用第一个字面量 `=` 分隔。
- `job` 中不能出现未编码的字面量分号 `;`，因为它是 `image` 地址的槽位分隔符。分号应编码为 `%3B`。
- `text` 必填，不能为空白。
- `brand` 必填。写普通名称（如 `Acme`）时，适配器会转换为 `{ "name": "Acme" }`；需要完整品牌对象时，把 JSON 对象编码后放入，例如 `%7B%22name%22%3A%22Acme%22%7D`。
- `platforms` 可选，逗号分隔，按小写 slug 透传。文档列出的输出场景包括 Instagram、LinkedIn、story、X、YouTube、Open Graph；适配器不硬编码这些枚举，真实平台标识以上游 Actor 为准。
- `format` 可选，只接受 `png`、`jpeg`；`jpg` 会归一化为 `jpeg`。未写时由上游使用自己的默认值；`image` 地址必须显式带格式。

### 三种对象地址

- `carousel-social-image-generator-inst-6279258d@article=<job>`
- `carousel-social-image-generator-inst-6279258d@pdf=<job>`
- `carousel-social-image-generator-inst-6279258d@image=<job>;<platform>;<format>`

示例（与 manifest 一致）：

```text
carousel-social-image-generator-inst-6279258d@article=text=Launch%20week%3A%203%20tips%20for%20better%20social%20posts|brand=Acme|platforms=instagram%2Clinkedin|format=png
carousel-social-image-generator-inst-6279258d@image=text=Launch%20week%3A%203%20tips%20for%20better%20social%20posts|brand=Acme|platforms=instagram%2Clinkedin|format=png;instagram;png
carousel-social-image-generator-inst-6279258d@pdf=text=Launch%20week%3A%203%20tips%20for%20better%20social%20posts|brand=Acme|platforms=instagram%2Clinkedin|format=png
```

## 业务输出

`resolve(address, options, ctx)` 返回 `{ type, data, links? }`。`data` 中不嵌 ref，关联对象通过顶层 `links` 给出。

### article

`data` 字段：

- `text`：归一化后的文案原文。
- `brand`：实际传给上游的品牌对象。
- `platforms`：job 中请求的平台数组；未指定时为 `null`。
- `format`：job 中请求的格式；未指定时为 `null`。
- `images`：上游返回并归一化后的图片对象数组，每项通常含 `url`、`platform`、`format` 及上游附加字段。
- `pdf`：第一份 PDF 对象；没有时为 `null`。

`links` 按实际返回内容生成：

- `image_<platform>_<format>`：对应图片，同一平台与格式只给一个链接。
- `pdf`：当上游确实返回 PDF 时给出。

### image

按地址中的平台和格式筛选上游图片。`data` 为命中的图片对象，至少包含：

- `url`：图片 HTTP(S) 地址。
- `platform`：地址中指定的平台。
- `format`：`png` 或 `jpeg`。
- 其余上游字段原样保留。

`links.article` 指向同一 job 的汇总对象；若本次运行也返回了 PDF，则附 `links.pdf`。上游结果中没有匹配项时抛 `OBJECT_NOT_FOUND`，不会拿第一张图片替代。

### pdf

`data` 为第一份 PDF 对象，至少含 `url`，其余上游字段保留。`links.article` 指向汇总对象；可识别平台/格式的图片会以 `image_<platform>_<format>` 链接给出。上游没有返回 PDF 时抛 `OBJECT_NOT_FOUND`。

### 错误码

- `OBJECT_INVALID_REF`：地址类型、job 字段、平台标识、格式或分号用法不合法。
- `OBJECT_AUTH_REQUIRED`：上游报鉴权、token、401 或 403 一类错误。
- `OBJECT_NOT_FOUND`：上游调用成功，但结果中没有请求的图片或 PDF。
- `OBJECT_UNAVAILABLE`：上游工具报其他错误、响应不是可解析的 JSON，或网络/运行时异常。

## 上游工具与中间转换

上游信息：

- 远程 MCP 地址：`https://mcp.apify.com/?tools=fluidfaith/carousel-social-image-generator`
- 传输：streamable HTTP。
- 鉴权：`Authorization: Bearer <Apify API token>`，也可以使用 Apify OAuth。
- 文档描述：输入轮播文案与品牌，输出 Instagram、LinkedIn、story、X、YouTube、Open Graph 的 PNG/JPEG 图片链接和轮播 PDF；按幻灯片计费，材料给出的价格是每张幻灯片 0.002 美元。

绑定到网关的原生工具名称为 `fluidfaith--carousel-social-image-generator`，遵循 Apify MCP 把 `用户名/Actorname` 暴露为 `用户名--Actorname` 的约定。

适配器只做一次 `ctx.mcp.call`，参数由 `buildInput` 构造：

```json
{
  "text": "job 解码后的文案",
  "brand": { "name": "Acme" },
  "platforms": ["instagram", "linkedin"],
  "format": "png"
}
```

- `image` 读取时，`platforms` 强制为 `[platform]`，`format` 强制为地址槽位中的格式，避免一次生成全部场景后再挑一张。
- `article` 与 `pdf` 读取时，透传 job 中可选的 `platforms` 与 `format`；未写则不下发这两个字段，由上游使用默认值。
- 可取消：`options.signal` 存在时作为第三个参数传给 `ctx.mcp.call`。

响应归一化规则：

1. 优先使用 `result.structuredContent`（非空时）；否则遍历 `result.content` 中 `type === "text"` 的块并尝试 `JSON.parse`。
2. 顶层数组直接作为数据集条目；对象优先取 `items`、`results`、`data` 中的数组；否则把该对象当作单条目。
3. 从条目中提取图片：`images` 数组、`images` 对象映射、`images` 字符串、`imageUrl`、带 `platform` 与 `url` 的条目，或 MIME 为 `image/*` 的条目。字段中找不到平台/格式时，尝试从对象键名（如 `instagram_png`）或 URL 扩展名推断。
4. 从条目中提取 PDF：`pdfUrl`、`pdf`、`pdfFile`，或 MIME/类型明确为 PDF 且含 `url` 的条目。
5. 平台统一小写，格式统一为 `png` 或 `jpeg`；无法识别平台或格式的图片仍保留在 `article.data.images` 中，但不会生成 `image` 链接，也无法通过 `image` 槽位命中。

## 部署与凭据

1. 将本目录作为扩展 `carousel-social-image-generator-inst-6279258d` 部署，入口为 `index.mjs`。
2. 在网关环境中提供 `APIFY_TOKEN`，值为 Apify API token 本体，不要写进文件或提交到仓库。
3. `gateway.yaml` 中请求头写为 `Authorization: "Bearer env:APIFY_TOKEN"`，由网关把 `env:APIFY_TOKEN` 替换为环境变量值。
4. 如果所在网关只支持整值占位、不支持在占位符前加 `Bearer `，则把请求头改为 `Authorization: "env:APIFY_AUTH"`，并把环境变量 `APIFY_AUTH` 设为完整的 `Bearer <token>`。
5. 超时为 120000 毫秒，可按生成耗时调整。网关需允许访问 `mcp.apify.com`。

## 未实测与假设说明

- 本包未发起真实上游调用：材料没有提供可用 token，也没有提供该 Actor 的 MCP 工具 JSON Schema 或真实响应样例。
- 工具名 `fluidfaith--carousel-social-image-generator` 是按 Apify MCP 命名约定推导的；输入字段 `text`、`brand`、`platforms`、`format` 是按文档“Slide text and a brand in”和输出场景做的业务映射；输出字段结构按常见 Apify 数据集条目形态归一化。这三点均需用真实 `tools/list` 或 Apify Store 输入页核对。若实际名称不同，只需调整 `index.mjs` 顶部的 `TOOL`、`buildInput`、`imageEntries` 和 `itemPdfs`。
- 示例地址的编码与解析逻辑是自洽的，但示例中的平台 `instagram`、格式 `png` 是否被当前 Actor 版本接受，以及品牌对象最小字段要求，均未实测。
- 上游是付费 Actor，每次读取都会产生一次生成运行并计费；相同 ref 重复读取可能因上游非确定性得到不同的签名 URL，适配器不做持久化或去重。
- 没有实现搜索，是因为材料只描述了一个生成型 Actor，没有可验证的搜索工具或候选集合。
