# 第 002 批选材

从公开 MCP Registry、GitHub 仓库说明与 README 中选出的 100 个候选。名单见 [selection.jsonl](selection.jsonl)。仅核对了公开信息和提交，尚未生成或实测这些适配器。

## 结果概览

| 项目 | 数量 |
| --- | ---: |
| 唯一来源 | 100 |
| 远端 MCP | 16 |
| 本地 MCP | 84 |

`transport` 是选材阶段的提示。16 条给出了远端地址，84 条暂按本地部署处理。生成时仍需根据所有业务路径独立判定 `fullyRemote`。

### 领域分布

| 领域 | 数量 | 领域 | 数量 |
| --- | ---: | --- | ---: |
| web | 7 | chinese | 5 |
| social | 6 | multimedia | 6 |
| research | 8 | finance | 9 |
| developer | 11 | news | 3 |
| commerce | 6 | geo | 6 |
| productivity | 7 | data | 8 |
| public | 6 | environment | 4 |
| entertainment | 3 | health | 5 |

### 语言分布

| 语言 | 数量 | 语言 | 数量 |
| --- | ---: | --- | ---: |
| Python | 34 | TypeScript | 33 |
| JavaScript | 8 | Go | 6 |
| Rust | 4 | C# | 3 |
| Kotlin | 2 | Swift | 2 |
| C++ | 2 | PHP | 2 |
| Java | 1 | Scala | 1 |
| Ruby | 1 | Zig | 1 |

## 复核与复选

以本批固定名单为准。选材工具按输入顺序选取，只检查标识与版本格式、历史和批内重复。`--online` 用 `git ls-remote` 和 `gh api` 确认仓库与固定提交，HEAD 有变化时仍保留固定版本。

```sh
# 对照首批 1000 条记录，检查 repo、id、adapterId 和已知 url
node factory/select.mjs
node factory/select.mjs --online

# 为下一批选材，显式累加历史名单
node factory/select.mjs --input candidates.jsonl --out next.jsonl --count 100 \
  --previous batches/001/results.jsonl \
  --previous batches/002/selection.jsonl
```
