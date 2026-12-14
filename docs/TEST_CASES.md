# My Body 测试用例 TC

用例定义不填写通过/失败；结果以同 SHA 的 CI acceptance-report 为准。当前自动测试证据为实际套件级，而非单用例独立执行；同一套件内的多个 TC 只显示关联套件结果。未来增加独立用例报告时保持 TC ID。来源「既有」表示从当前已确认行为整理，没有伪造 DR 票号；新需求必须记录真实 DR Issue。

| TC ID | AR ID | 来源 | 验收用例 | 证据套件 / 方式 |
|---|---|---|---|---|
| MW-TC-001 | MW-AR-001 | 既有 | 全混合、独立与混合、非法计数和缺失值 | SleepReportTest.java |
| MW-TC-002 | MW-AR-002 | 既有 | 真实设备反馈是否有效且未过度干扰 | 真机 |
| MW-TC-003 | MW-AR-003 | 既有 | 夜间候选、跨日及未知结果 | PhoneSleepInferenceTest.java |
| MW-TC-004 | MW-AR-004 | 既有 | 重复分析命中缓存、条件变化失效 | 待自动化 |
| MW-TC-005 | MW-AR-005 | 既有 | 原始 JSON 不变且不包含原始日志 | SleepReportTest.java |
| MW-TC-006 | MW-AR-006 | 既有 | 超长报告限长及省略数量 | SleepReportTest.java |
| MW-TC-007 | MW-AR-006 | 既有 | 未观察与已观察零值区分 | SleepReportTest.java |
| MW-TC-008 | MW-AR-007 | 既有 | 干预参数、偏移、试验结果及版本关联 | SleepReportTest.java |
| MW-TC-009 | MW-AR-008 | 既有 | 两个会话切换及分享报告一致 | 真机 |
| MW-TC-010 | MW-AR-009 | 既有 | 默认计时及超时负数 | test_rest_timer.js |
| MW-TC-011 | MW-AR-010 | 既有 | 热力图分档及失败组剔除 | test_workout_date_heat.js |
| MW-TC-012 | MW-AR-011 | 既有 | 合成音频音高及静音 | VoiceLabDspTest.java |
| MW-TC-013 | MW-AR-012 | 既有 | 并发冲突、幂等及丢失响应重试 | GitHubApiSyncTest.java |
| MW-TC-014 | MW-AR-013 | 既有 | 差分生成与还原往返 | test_apk_delta.py |
| MW-TC-015 | MW-AR-014 | 既有 | 真机差分安装和数据保留 | 真机 |
| MW-TC-016 | MW-AR-015 | [#31](https://github.com/z2846852/mywork/issues/31) | 模拟新旧地址切换、重定向、错误 ID、公开仓库拒写 | GitHubApiSyncTest.java |
| MW-TC-017 | MW-AR-018 | [#31](https://github.com/z2846852/mywork/issues/31) | 覆盖升级后实际 PAT 同步，确认本地待同步记录保留 | 真机 |
| MW-TC-018 | MW-AR-016 | [#33](https://github.com/z2846852/mywork/issues/33) | 旧肱二头肌、内置动作改分类、未知旧分类、四分类入口 | test_workout_date_heat.js |
| MW-TC-019 | MW-AR-017 | [#33](https://github.com/z2846852/mywork/issues/33) | 真机编辑、同步、重启及历史曲线连续；320–390px 编辑区无重叠、可点击、刷新不丢草稿（Chromium smoke 提供辅助证据） | 真机 |
| MW-TC-022 | MW-AR-022 | 既有 | 无反馈结束直接读取缓存；反馈屏蔽与掉帧保留空白，停录和历史打开不自动重算；手动补算及异常退出 | LiveSleepTraceTest.java + test_sleep_recording.js + 真机 |
| MW-TC-023 | MW-AR-023 | My Dev 反馈 | 从声音页开始，静音不推进，发声绘图，再静音、再发声继续；报错保持提示且可重新开始。 | test_browser_smoke.cjs |
| MW-TC-024 | MW-AR-023 | My Dev 反馈 | 真机前台超过系统自动息屏时长，停声再发声，声音仍在采集并更新；结束或切后台确认麦克风释放；如遇原生输入中断，检查恢复或错误提示。 | 真机 |
| MW-TC-025 | MW-AR-024 | My Dev 反馈 | 八小时合成追踪数据：逐秒分块、迟到得分和门槛回补、缺测不填零、事件增量和模拟快照。历史诊断图的响度柱保留分桶最大值及 AI 峰值，不重复连接响度柱顶，缺测不连线，缺口灰色标识，不拉低显示轴且不画门槛；明细的参考均线和原值不变；背景 P20 排除缺测；实际及模拟遍数共用刻度、相邻事件合计且未知不猜测。 整晚总览默认显示疑似鼾声密度、实际提醒及下方响度和门槛；点击分别打开十分钟或一分钟明细，核对触发位置和历史门槛、差值及命中数，旧记录缺项不猜测；无效参数、重算失败和零模拟触发均不应切换视图或改变实际提醒。 | LiveSleepTraceTest.java + test_sleep_recording.js |
| MW-TC-026 | MW-AR-024 | My Dev 反馈 | 读取缓存期间开录，日期选择器只出现一次进行中会话，无额外模式键；停止前即显示保存后同一 sleepWaveCanvas：整段/1 小时/10 分钟/1 分钟、图层、密度、提醒明细和实记门槛可用；实际未确认变为确认，后台模拟显示覆盖终点、正常增量不触发全量重算。检查真实定时刷新、跟随末端、留在手动查看位置、同 ID 终态缓存载入。切换往夜、无缓存和录制中会话，再切尾部或早先一分钟、趋势；确认顶部计时继续，往夜波形与候选可查看、回听禁用，无额外开停录或解码。覆盖 A→B→A 迟到回复、重复点停录、极短录音结束后旧列表迟到、主动选择不被结束抢走。真机锁屏恢复后核对起止、累计及文件，结束后可回听。 | test_browser_smoke.cjs + 真机 |
| MW-TC-027 | MW-AR-025 | 用户语音需求 | 合成跨界、午夜子计数、锁屏及缺数据；真机验证无录音仍同步、重复重试不重传、改分界不混用、无权限不上传。 | PhoneUsageTotalsTest.java + 真机 |
| MW-TC-028 | MW-AR-026 | 用户闪退反馈 | 检查网络调度权限、异常隔离、启动顺序；Android 14+ 保留旧数据覆盖升级后冷启动，日报可用或降级。 | test_android_startup_contract.py + 真机 |
| MW-TC-029 | MW-AR-027 | My Plan 反馈 | 首页、日志和统计页显示 My Body；日志→功能使用统计独立页可进入并返回，切换日期可区分无记录与明确零次；恢复或重复导航不计；手动进入功能计一次；未获授权的控件禁止同步；本机和云同步各自启用、失败可重试；真机确认一次训练保存及一次开始录音各只记一次、功能日报留在指定私有库且不修改健康数据。 | test_browser_smoke.cjs + 真机 |
| MW-TC-030 | MW-AR-024, MW-AR-028 | 用户反馈 | 已保存录音显示原始疑似鼾声总时长；测试入口可见且不自动开麦；点提醒可区分计划与实播并说明时长上限。录音单键随状态调用开始和停止；图表上、下播放/暂停按钮同步；播放中拖动波形时仅更新选点和时间，不调用音频接口；松手只停止旧播放，迟到的播放状态不得覆盖选点。暂停或结束后也只选点，点播放才从新位置开始。合成传感器序列验证亮屏/熄屏、双向翻转和防误报；独立测试不启动录音，历史只显示翻转时间并可定位。真机验证录音期间锁屏连续记录。 | test_sleep_recording.js + test_sleep_flip.sh + test_browser_smoke.cjs + 真机 |
| MW-TC-034 | MW-AR-031 | 录音诊断 | 页面和通知停止分别记录；主动点击后封装失败仍判中断；异常进程退出不伪造点击；私有摘要不足 1 KB，不包含 PID 或原始日志。 | SleepRecordingDfxTest.java + test_sleep_startup.js + 真机 |
| MW-TC-033 | MW-AR-031 | 真机录音 | 锁屏 100 分钟及 480 分钟；盯同一会话、文件增长、持久手动停止来源和实际音频轨。另测强停后原会话续录、直接保存、延后、二次中断和图表对齐。宿主 SleepRecoveryTest.java 强杀合成 AAC 写入进程，浏览器测交互，不代替真机。 | [设备脚本与步骤](SLEEP_DEVICE_REGRESSION.md) |
| MW-TC-031 | MW-AR-029 | 用户反馈 | 浏览器验证入口、取消不调用与进度；源代码检查仅应用自录、删前核验私库分块及清单。GitHub / 真机验收需用可丢弃样本验证 404 补传、认证失败、哈希不匹配、无曲线、30 天边界及保留元数据。 | test_sleep_startup.js + test_browser_smoke.cjs + 真机 |
| MW-TC-032 | MW-AR-030 | 用户反馈 | 更新入口先走静态索引；API 限流或断网仅余缓存时不下载，不打开安装器；签名、版本和校验和不变。源代码检查之外，真机分别验证正常更新与无法确认新版本的提示。 | test_apk_update_contract.js + 真机 |
