# 第 001 批：旧工厂基线

| 口径 | 成功 | 失败 | 成功率 |
| --- | ---: | ---: | ---: |
| 第一次生成 | 565 | 435 | 56.50% |
| 第二次生成（仅重试首轮失败） | 304 | 131 | 69.89% |
| 两次累计（按 1000 个唯一 ID） | 869 | 131 | 86.90% |
| 最终目录收录（按 1000 个唯一 ID） | 689 | 311 | 68.90% |

`generated` 按各轮当时的进度记录统计，标准中途有变化。首轮产物中 180 个未通过后续结构校验（加载 130、网关配置 41、能力为空 9）。第二次增加 30.40 个百分点。最终收录的 689 项业务实测：通过 26，部分通过 34，失败 178，未测 451。生成成功不代表可用。

逐项见 [results.jsonl](results.jsonl)，`retry: null` 表示未重试，`catalog: null` 表示未收录。按 `adapterId` 关联 Git 中 [首轮进度](https://github.com/djasdh/asg-adapters/blob/d528da5c140ff7c81d719339265d9393535e764c/batches/001/progress.jsonl)、[重试名单](https://github.com/djasdh/asg-adapters/blob/5121b70308a3f06ee2cb64ba286e81c1f9c09de3/batches/001/failed-attempt-1.jsonl)、[累计进度](https://github.com/djasdh/asg-adapters/blob/5121b70308a3f06ee2cb64ba286e81c1f9c09de3/batches/001/progress.jsonl) 与 [目录](https://github.com/djasdh/asg-adapters/blob/5121b70308a3f06ee2cb64ba286e81c1f9c09de3/catalog/index.json)。
