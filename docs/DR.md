# 原始需求 DR（收件箱与模块索引）

原始需求的唯一来源是 [GitHub Issues](https://github.com/z2846852/mywork/issues)，由 My Soul / My Dev 新增。DR ID 为 `DR-<Issue number>`，不因改组、更名而改变。这里不复制用户原文或手工维护数量。用户录入只需原文；AI 分类和拆解，不擅自修改原文。原始需求使用 soul:new 等生命周期标签，开发子任务使用 soul:task，排除 PR。

每条 DR 选择一个主要 area 标签；跨模块关联写在拆解评论中，不重复计数。没有分类时显示未分类。标签可以由 AI 领取时补充；没有标签创建权限时记录阻塞，不假装已经打标。

| 分组 | 标签 | 需求入口 |
|---|---|---|
| 睡眠 · 鼾声反馈 | area:sleep-snore | [查看](https://github.com/z2846852/mywork/issues?q=is%3Aissue+label%3Aarea%3Asleep-snore) |
| 睡眠 · 录音分析 | area:sleep-audio | [查看](https://github.com/z2846852/mywork/issues?q=is%3Aissue+label%3Aarea%3Asleep-audio) |
| 睡眠 · 指标报告 | area:sleep-report | [查看](https://github.com/z2846852/mywork/issues?q=is%3Aissue+label%3Aarea%3Asleep-report) |
| 健身 · 训练记录 | area:workout | [查看](https://github.com/z2846852/mywork/issues?q=is%3Aissue+label%3Aarea%3Aworkout) |
| 健身 · 趋势分析 | area:fitness-trend | [查看](https://github.com/z2846852/mywork/issues?q=is%3Aissue+label%3Aarea%3Afitness-trend) |
| 身体测量 | area:body | [查看](https://github.com/z2846852/mywork/issues?q=is%3Aissue+label%3Aarea%3Abody) |
| 饮食营养 | area:nutrition | [查看](https://github.com/z2846852/mywork/issues?q=is%3Aissue+label%3Aarea%3Anutrition) |
| 声音与发音 | area:voice | [查看](https://github.com/z2846852/mywork/issues?q=is%3Aissue+label%3Aarea%3Avoice) |
| 数据与同步 | area:data-sync | [查看](https://github.com/z2846852/mywork/issues?q=is%3Aissue+label%3Aarea%3Adata-sync) |
| 安装与升级 | area:update | [查看](https://github.com/z2846852/mywork/issues?q=is%3Aissue+label%3Aarea%3Aupdate) |
| 公共界面 | area:ui | [查看](https://github.com/z2846852/mywork/issues?q=is%3Aissue+label%3Aarea%3Aui) |
| 未分类 | area:uncategorized 或无 area 标签 | [全部未关闭需求](https://github.com/z2846852/mywork/issues?q=is%3Aissue+is%3Aopen) |

DR -> [AR](REQUIREMENTS.md) -> [TC](TEST_CASES.md) -> 实际 CI 报告。初始 AR/TC 来自已确认的既有行为与现有测试，不伪造历史 Issue。新增 DR 时在 Issue 评论记录关联 AR/TC ID、开发路径、验收、提交/PR 及真实结果。关闭前核对所需真机验收。
