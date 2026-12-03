# My Work developer rules

Read README's My Kit section and [MyKit instructions](https://github.com/z2846852/mykit/blob/4869a6f7de97038dbb8606f9a74f455bb61cfa73/AGENTS.md). Preserve existing package, signature and version; use mykit.lock, separate fast APK and nightly regression. Follow the risk-based development paths below. Do not regenerate signing key or substitute another app's key. Private SDK checkout requires MYKIT_READ_TOKEN (Contents Read only), with local fallback when absent. Shared changes update both pin and fallback. No arbitrary new review/approval flows.

## DR / AR / TC 工作队列

- 先读 [原始需求与模块索引](docs/DR.md)、[软件需求表](docs/REQUIREMENTS.md)、[测试表](docs/TEST_CASES.md)，再读取 GitHub 未关闭 Issues、已有 PR 和当前 main SHA。My Soul 新票（soul:new）即 DR，保留用户原文和票号；不复制私有原始业务数据到 Issue 或测试。
- 按 DR.md 的 area:* 主分组分类，未分类也可录入；类别与状态、优先级独立。拆解为稳定 MW-AR-NNN、MW-TC-NNN，原始 Issue 评论记录关联、依赖、路径、验收及证据。先查既有 ID 和领取状态，避免重复拆解或冲突修改。同一 AR 可服务多个 DR。
- 遵循 [My Kit 开发分流](https://github.com/z2846852/mykit/blob/b7de22d181b9e7950f32b5098c5f0952b59ec2c9/docs/development-flow.md)：低风险 direct；复杂或高风险 pr；多阶段 tracked；不要求每个 AR 必建 Issue 或 PR。此规则替代 README 旧的默认全部直推约定；用户明确要求与分支保护优先。不得绕过签名、数据保护、必要测试或审查。
- 添加或修改 AR 时同步 TC；只有真实断言对应的测试套件才可关联。运行 nightly-tests，查看同源 SHA 的 acceptance-report 和 test-case-report。CI 自动写结果，不人工填绿；套件关联通过不是独立 TC 通过。缺报告、跳过、取消、未知、真机待验都不得算已闭环。
- PR 合并、提交、出包均不等于验收。Issue 评论回写对应 AR/TC、代码 SHA、CI 及待验项，全部必要条件通过才能关闭 DR；未完成保持打开。没有后台执行器时由用户发起的后续 Agent 会话继续领取。
