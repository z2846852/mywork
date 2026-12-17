# My Work developer rules

## 仓库所有者强制规则：默认直提，PR 必须获得授权

- 默认直接在正式默认分支（main；若仓库为 master 则 master）完成修改、提交、推送、CI 与发布。不默认创建开发分支，不擅自创建 PR。
- 只有用户本次明确要求 PR，或先询问用户且获得明确同意，才允许创建 PR。复杂、高风险、重构、多阶段任务或 Issue/DR/AR/TC 跟踪本身均不是授权；如认为必须走 PR，先说明原因并询问，不得自行决定。
- 用户授权 PR 后，默认完成测试、审查、合并回正式分支并触发正式构建/发布，除非用户明确要求保留待审或禁止合并；不能只提交 PR 就宣称交付。既有未合并 PR 不得擅自合并未核验的改动。
- 直接提交也必须保留必要测试、签名、数据保护、并发检查与回滚能力；不得强推、覆盖其他开发者、绕过分支保护或伪造验收。若正式分支保护阻止直提，先报告并询问用户。
- 本条为 2026-12-03 仓库所有者最新明确指令，优先于 README、旧 AGENTS、MyKit 固定历史版本、模板、开发分流或其他文档中的任何自动 PR 约定。Issue 仍可用于需求管理，但不自动产生 PR。

Read README's My Kit section and [MyKit instructions](https://github.com/z2846852/mykit/blob/4869a6f7de97038dbb8606f9a74f455bb61cfa73/AGENTS.md). Preserve existing package, signature and version; use mykit.lock, separate fast APK and nightly regression. Follow the risk-based development paths below. Do not regenerate signing key or substitute another app's key. Private SDK checkout requires MYKIT_READ_TOKEN (Contents Read only), with local fallback when absent. Shared changes update both pin and fallback. No arbitrary new review/approval flows.

## DR / AR / TC 工作队列

- 先读 [原始需求与模块索引](docs/DR.md)、[软件需求表](docs/REQUIREMENTS.md)、[测试表](docs/TEST_CASES.md)，再读取 GitHub 未关闭 Issues、已有 PR 和当前 main SHA。My Soul 新票（soul:new）即 DR，保留用户原文和票号；不复制私有原始业务数据到 Issue 或测试。
- 按 DR.md 的 area:* 主分组分类，未分类也可录入；类别与状态、优先级独立。拆解为稳定 MW-AR-NNN、MW-TC-NNN，原始 Issue 评论记录关联、依赖、路径、验收及证据。先查既有 ID 和领取状态，避免重复拆解或冲突修改。同一 AR 可服务多个 DR。
- 默认 direct；多阶段 tracked 通过 Issue 跟踪及正式分支提交；仅经用户明确授权才使用 PR。不得绕过签名、数据保护、必要测试或审查。
- 添加或修改 AR 时同步 TC；只有真实断言对应的测试套件才可关联。运行 nightly-tests，查看同源 SHA 的 acceptance-report 和 test-case-report。CI 自动写结果，不人工填绿；套件关联通过不是独立 TC 通过。缺报告、跳过、取消、未知、真机待验都不得算已闭环。
- PR 合并、提交、出包均不等于验收。Issue 评论回写对应 AR/TC、代码 SHA、CI 及待验项，全部必要条件通过才能关闭 DR；未完成保持打开。没有后台执行器时由用户发起的后续 Agent 会话继续领取。

- 公共组件变更遵循 [MyKit 组件快照同步规范](https://github.com/z2846852/mykit/blob/main/docs/snapshot-sync.md)；按中央清单登记的文件同步，宿主独立编译，未登记或定制代码需审核，不覆盖签名、业务数据、宿主接线。无需每次手动更新整库快照。

- Git 历史和写入体积遵循 [MyKit Git 规范](https://github.com/z2846852/mykit/blob/f9580a16b3cf03fea2471562a6635647e9078b98/docs/git-history.md)：最近10次提交逐文件显示 Git blob 大小；删除标记父提交大小，未知不冒充零。写入前关注实际待上传字节，睡眠历史只同步分析 JSON，不自动上传 M4A。

## Public repository privacy gate (2026-12-16)
- My Work is public app code only; MyHealthData is the private source of truth. Never copy real health or identity data, credentials, private photos or recordings into public files, tests, commit messages, issues, logs or releases.
- Use privacy/privacy_gate.py before every commit and push; install the versioned .githooks (merge existing hooks if any). API writers must preflight candidate content before remote writes. Nonzero blocks; no bypass. Existing approved Demo and legacy signing exceptions are exact path+blob ID only. No new exception without explicit owner approval. CI is a post-push backstop, not pre-publication protection.

- Privacy Gate V2: preserve exact rule-scoped exceptions; install commit-msg as well as pre-commit/pre-push. Do not send raw file paths or matching values to public logs. Public CI must never receive private health data or its access tokens. Review generated release contents before upload. Direct main pushes remain subject to trusted local/API preflight; CI cannot retract a public push.
