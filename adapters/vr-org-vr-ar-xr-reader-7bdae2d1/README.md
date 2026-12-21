# VR.org VR / AR / XR 阅读器适配器

## 上游与地址

- 适配器 ID：`vr-org-vr-ar-xr-reader-7bdae2d1`
- 上游：`org.vr/vr-mcp`，包名为 `vr-org-mcp`，版本固定为 `0.5.3`
- 上游仓库：`https://github.com/evanatpizzarobot/vr-org-mcp`
- 上游远端地址：`https://vr.org/mcp`
- 上游说明：只读的 VR / AR / XR 新闻、原创文章、活动、优惠和购买指南服务

本适配器通过 `ctx.mcp.call` 调用上游，不直接访问 HTTP，也不保存任何状态。

## 部署方式

`gateway.yaml` 使用 stdio 启动固定版本的 npm 包：

```text
npx -y vr-org-mcp@0.5.3
```

上游包声明需要 Node.js 22 或更高版本，并需要能访问 npm registry 与 `vr.org`。如果部署环境不能运行 `npx`，可改用上游公开的远端 MCP 地址 `https://vr.org/mcp`，但本交付未为该远端方式配置适配器。

网关为扩展绑定以下三个只读工具：

- `list_vr_originals`：读取原创文章列表
- `get_vr_article`：按 slug 读取原创文章全文
- `get_vr_events`：读取即将举办的活动列表

没有绑定任何写操作。

## 凭据要求

上游声明为无密钥、公开只读服务，因此不需要配置 API Key、OAuth 或其他凭据，`gateway.yaml` 中也没有密钥占位。

在受限网络中，如果无法访问 npm registry 或 `vr.org`，读取会失败。本适配器不会把这种失败伪装成空对象或不存在的业务对象。

## 业务对象与寻址

### `news`

`news` 表示 VR.org 的原创文章。适配器把上游原创文章列表中的 slug 或 `vr.org` 文章 URL 的最后路径段转换为 `news=<slug>`。

- `...@news=<slug>`：先调用 `list_vr_originals` 取回文章列表，再调用 `get_vr_article` 读取全文。
- `...@news=latest`：读取当前列表中最新一篇可定位的原创文章，再读取全文。

例如：

```text
vr-org-vr-ar-xr-reader-7bdae2d1@news=latest
```

适配器会解包文章响应，并检查响应至少包含可识别的文章字段。上游错误或空响应会抛出错误，不会当作文章对象返回。

### `event`

`event` 表示 VR.org 的 upcoming 活动。`get_vr_events` 不支持按 ID 单独查询，因此适配器先读取活动列表，再按活动 ID、slug、活动页 slug 或标题与日期生成的稳定键进行匹配。

- `...@event=<key>`：在 `get_vr_events` 结果中查找对应活动。
- `...@event=next`：取 `get_vr_events` 返回的最近一场活动。

例如：

```text
vr-org-vr-ar-xr-reader-7bdae2d1@event=next
```

找不到活动时返回 `OBJECT_NOT_FOUND`，不会生成虚假活动。

## 搜索能力

搜索入口为 `gateway.search:vr-org-vr-ar-xr-reader-7bdae2d1`。

当前实现只使用 `list_vr_originals` 与 `get_vr_events`：

1. 拉取上游返回的原创文章和 upcoming 活动；
2. 在标题、摘要、分类、标签、活动时间与地点等可见文本中按关键词过滤；
3. 返回可直接解析的 `news` 或 `event` 引用以及单行标题和内容摘要。

搜索结果中的引用都来自本次上游响应，不缓存、不虚构 ID。由于 `get_vr_article` 只接受原创文章 slug，聚合新闻中的第三方外链目前不能作为可独立读取的 `news` 对象返回，因此搜索不会把无法解析的第三方链接伪造成引用。`search_vr_news` 也没有被绑定，因为其返回的聚合条目缺少可直接定位详情的稳定标识。

搜索范围受上游 `list_vr_originals` 和 `get_vr_events` 实际返回条数限制，不代表 VR.org 全部历史文章或全部活动。

## 未实测与已知限制

- 本交付编写时没有在真实网络环境中运行上游 MCP，也没有实际验证 `https://vr.org/mcp` 或 `npx vr-org-mcp@0.5.3` 的可用性。
- 上游工具的参数名依据公开 README 与工具 Schema 编写；`get_vr_article` 使用 `{ slug }`，`list_vr_originals` 与 `get_vr_events` 使用空参数。
- 上游响应字段的截取包含常见字段回退和数组回退，但未针对真实响应逐字段跑通。若上游实际字段布局与本适配器的识别集合不同，可能返回 `OBJECT_UPSTREAM_ERROR`。
- `get_vr_events` 没有按 ID 查询的参数，因此 `event` 引用依赖当前活动列表；活动下架后原引用可能无法解析。
- `next` 和 `latest` 是动态别名，会随上游更新而变化；具体活动键或文章 slug 才对应单条记录。
- 搜索在适配器内本地过滤，不调用上游全文搜索，因此召回受列表工具返回数量限制。
- 未使用任何实际凭据，也没有测试需要登录的场景；按上游说明，本项目本身不需要登录。
