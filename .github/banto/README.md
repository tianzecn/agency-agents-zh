# Banto 伙伴市场数据

本目录供 [Banto](https://banto.wangpisi.com) 的「发现伙伴」使用。`tianzecn/banto-official-plugins` 每天读取本仓 main 的提交，把这里列出的角色和伙伴团转换成 Banto 社群伙伴并发布到市场。本目录只放数据，不放转换程序。

| 文件 | 作用 |
| --- | --- |
| `catalog.json` | `directories` 列出上架哪些角色目录及其 Banto 分类；`files` 逐个覆写分类；`exclude` 列出不上架的角色及原因（例如与 Banto 官方伙伴重复） |
| `listings.json` | 每个角色在市场上的英文名称与简介（名称至多 64 字，简介至多 200 字） |
| `teams/<slug>/team.json` | 社群伙伴团：名称、简介、英文名称与简介、分类、建群时的群名、成员（角色文件路径，2 到 10 位）和分工说明文件 |
| `teams/<slug>/files/` | 分工说明，加团时放进群的共享文件 |
| `check.mjs` | 检查以上数据，`node .github/banto/check.mjs` |

Banto 分类只有 `business`、`content`、`development`、`finance`、`operations`、`lifestyle`，每项一到两个。

## 改动怎么进入市场

- 改角色正文、`catalog.json`、`listings.json` 或伙伴团，推到 main 后，下一次同步会给内容有变的项目加版本号并发布；公司在伙伴库看到「有新版」，逐项比对后自行决定是否更新。
- 从目录移除或加入 `exclude` 的角色会从市场下架，公司已加入的照常可用。
- 新出现但没有英文简介的角色，英文暂用中文名称与简介，`check.mjs` 会提示补上。

## 上游同步

`.github/workflows/banto-sync-upstream.yml` 每天合并 `jnMetaCode/agency-agents-zh` 的 main：能干净合并且 `check.mjs` 通过就直接推到 main，否则推到 `sync/upstream` 并开 PR 等人工处理。上游改动 `.github/workflows` 时 Actions 无权推送，需要在 GitHub 上用 Sync fork 手动合并。
