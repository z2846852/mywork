# My Body 软件需求 AR（长期回归契约）

来源：[DR 索引](DR.md)；[TC 用例表](TEST_CASES.md)。本表初始条目为既有已确认需求和当前收敛工作，不冒充已经通过。四列遵循 My Kit v1；关联测试使用套件名与源码链接。ID 全局稳定，不随分组移动改号。后续新 DR 的关联写入 Issue 评论及 TC 来源列；不凭构建或套件结果推断真机体验。

## 睡眠 · 鼾声反馈

| ID | 自然语言需求 | 可观察验收条件 | 验收测试 / 覆盖 |
|---|---|---|---|
| MW-AR-001 | 实际混合干预不重复计数。 | 声音、振动均含混合时，输出总数按并集计算；无效或未知输入不报零。 | [SleepReportTest.java](../scripts/java_tests/com/z2846852/bodytrace/SleepReportTest.java) |
| MW-AR-002 | 夜间反馈真实效果与睡眠影响需要单独验收。 | 真机确认触发输出、观察效果、干扰及反馈强度，不能把程序执行成功视为止鼾。 | 真机 |

## 睡眠 · 录音分析

| ID | 自然语言需求 | 可观察验收条件 | 验收测试 / 覆盖 |
|---|---|---|---|
| MW-AR-003 | 手机行为推断保留真实睡眠未知状态。 | 正常夜间候选、跨日时间及未知情况与已确认记录区分，不声称实测睡眠。 | [PhoneSleepInferenceTest.java](../scripts/java_tests/com/z2846852/bodytrace/PhoneSleepInferenceTest.java) |
| MW-AR-004 | 实时与离线分析不得无意义重复推理。 | 录音、模型版本及参数一致时复用有效缓存；条件变化才重新分析。 | 待自动化 |
| MW-AR-035 | 对照录音与画面复核停鼾和翻身。 | 独立可关图层，区分先后、接近、未见、未知与动作对照。按录音时钟定位并跳过中断；不判因果或呼吸暂停。 | [GitHubApiSyncTest.java](../scripts/java_tests/com/z2846852/bodytrace/GitHubApiSyncTest.java), [test_browser_smoke.cjs](../scripts/test_browser_smoke.cjs), 真机 |

## 睡眠 · 指标报告

| ID | 自然语言需求 | 可观察验收条件 | 验收测试 / 覆盖 |
|---|---|---|---|
| MW-AR-005 | 分享报告与原始快照分离。 | 导出不修改输入；不包含逐秒窗口、原始事件或重复比较数据。 | [SleepReportTest.java](../scripts/java_tests/com/z2846852/bodytrace/SleepReportTest.java) |
| MW-AR-006 | 分享报告有界且缺失值如实呈现。 | 小时最多24、干预最多100；省略数量正确；未知观察与观察到零区分；合成超长报告小于9000字符。 | [SleepReportTest.java](../scripts/java_tests/com/z2846852/bodytrace/SleepReportTest.java) |
| MW-AR-007 | 精简报告保留可分析的干预强度与策略结果。 | 按已记录偏移和试验 ID 关联参数及策略版本结果，不凭空补全。 | [SleepReportTest.java](../scripts/java_tests/com/z2846852/bodytrace/SleepReportTest.java) |
| MW-AR-008 | 指标页显示明确的本次录音和有效统计。 | 真机切换两次不同日期录音；验证摘要、反馈详情、复制报告均对应选中会话。 | 真机 |

## 健身 · 训练记录

| ID | 自然语言需求 | 可观察验收条件 | 验收测试 / 覆盖 |
|---|---|---|---|
| MW-AR-009 | 休息计时允许负数超时。 | 默认休息时间按动作选择；倒计时过零后显示负秒。 | [test_rest_timer.js](../scripts/test_rest_timer.js) |
| MW-AR-016 | 动作可编辑，收敛为胸、肩、背、腿（[DR #33](https://github.com/z2846852/mywork/issues/33)）。 | 改名、改部位沿用原动作 ID；旧肱二头肌归肩；无其他分类入口，未归类记录保留并可手动归类。 | [test_workout_date_heat.js](../scripts/test_workout_date_heat.js) |
| MW-AR-017 | 动作编辑真机验收（DR #33）。 | 实机编辑后同步、重启，历史曲线连续，实际动作 ID 不变；窄屏编辑表单不覆盖下条动作，保存/取消可点，后台刷新不打断。 | 真机 |

## 健身 · 趋势分析

| ID | 自然语言需求 | 可观察验收条件 | 验收测试 / 覆盖 |
|---|---|---|---|
| MW-AR-010 | 热力图按有效训练组统计，失败组不增加训练量。 | 肌群颜色强度分档正确，失败尝试与有效组分别统计。 | [test_workout_date_heat.js](../scripts/test_workout_date_heat.js) |
| MW-AR-032 | 概况与趋势共享力量趋势总图。 | 概况日历下显示原总图；切换页面复用同一 DOM、筛选与图例，不影响独立动作趋势。概况总图可独立折叠，原生本地偏好跨重启恢复，趋势页不受折叠影响。总图选中动作可以置顶该动作卡；详情选点、最近组、同日组仅联动高亮和记录，保留现有卡顺序与图表视口。 | [test_ui.js](../scripts/test_ui.js), [test_workout_date_heat.js](../scripts/test_workout_date_heat.js), [test_browser_smoke.cjs](../scripts/test_browser_smoke.cjs), 真机 |

| MW-AR-033 | 身体页展示历史体成分，且骨骼肌与总肌肉量独立。 | 体重、体脂率、骨骼肌、估算身体年龄各有曲线；跨年轴显示年份，录入和同步不遗漏字段。 | [test_ui.js](../scripts/test_ui.js), 真机 |

| MW-AR-034 | 器械标称重量与滑轮倍率独立记录，趋势使用等效重量。 | 1:1、2:1可切换；90kg ÷2为45kg；原始标称、倍率和等效重量同步保存，每个动作独立记忆1×/2×选择，重启仍保留，未设置时优先沿用最近倍率（无记录默认1×），编辑/历史趋势不重复换算。 | [test_ui.js](../scripts/test_ui.js), 真机 |

| MW-AR-036 | 训练趋势能标注换健身房的日期。 | 私有日记录上的换场馆标记在跨越该日期的概况及单项训练曲线上以竖虚线出现，不要求当天有点；仅有一侧数据时不画，不改变范围、负重或身体、睡眠图。训练组、折线、刻度、换场馆标记共用分段自然日横坐标：相邻记录日相隔超过21天时压缩成7天显示宽度，标注折叠与中间无图中记录的天数，断开跨折叠区的折线；其他间隔按自然日比例。同日不横移，重叠组均可选中编辑。 | [test_trend_dates.js](../scripts/test_trend_dates.js), [GitHubApiSyncTest.java](../scripts/java_tests/com/z2846852/bodytrace/GitHubApiSyncTest.java), [test_browser_smoke.cjs](../scripts/test_browser_smoke.cjs), 真机 |

## 声音与发音

| ID | 自然语言需求 | 可观察验收条件 | 验收测试 / 覆盖 |
|---|---|---|---|
| MW-AR-011 | 音高测量在合成信号下准确，静音不虚报。 | 440Hz 对应 A4；测试频率误差在既有断言范围内；静音无音高。 | [VoiceLabDspTest.java](../scripts/java_tests/com/z2846852/bodytrace/VoiceLabDspTest.java) |
| MW-AR-023 | 声音页在前台连续捕捉并更新音高，不把安静当作录音结束。 | 有效发声更新频率图和五线谱；停声时保留最后音高并提示仍在监听；恢复发声继续绘图；真中断保留曲线和原因。主动结束或离开应用时关闭麦克风。 | [test_browser_smoke.cjs](../scripts/test_browser_smoke.cjs), 真机 |

## 数据与同步

| ID | 自然语言需求 | 可观察验收条件 | 验收测试 / 覆盖 |
|---|---|---|---|
| MW-AR-012 | GitHub 数据并发同步不丢记录且重试幂等。 | SHA 冲突后重新读取并合并；相同 UUID 或响应丢失后的重试不重复写入。明确中断的 TLS 只读请求最多重连一次；证书错误不绕过，同源连接故障合并提示且详情可查。 | [GitHubApiSyncTest.java](../scripts/java_tests/com/z2846852/bodytrace/GitHubApiSyncTest.java), [test_ui.js](../scripts/test_ui.js) |
| MW-AR-015 | 私有数据仓库重命名兼容（[DR #31](https://github.com/z2846852/mywork/issues/31)）。 | 新旧名称对应同一私有仓库 ID；拒绝错误身份或公开仓库；保留路径、待同步记录与幂等写入。 | [GitHubApiSyncTest.java](../scripts/java_tests/com/z2846852/bodytrace/GitHubApiSyncTest.java) |
| MW-AR-018 | 数据仓库改名真机验收（DR #31）。 | 覆盖升级后实际 PAT 同步且旧待同步记录保留。 | 真机 |

## 安装与升级

| ID | 自然语言需求 | 可观察验收条件 | 验收测试 / 覆盖 |
|---|---|---|---|
| MW-AR-013 | APK 差分还原与目标一致。 | 合成 APK 二进制差分往返得到完全相同的目标字节。 | [test_apk_delta.py](../scripts/test_apk_delta.py) |
| MW-AR-014 | 原安装版本实际差分覆盖升级。 | 真实 Android 下载、安装、启动且保留旧数据；失败可回退。 | 真机 |
| MW-AR-030 | 手动升级不得用旧的 Release 缓存选择下载目标。 | 先查最新版静态索引；不可用才实时查 API；只有缓存时显示延期且不下载；准备成功仍校验 APK 后才打开系统安装器。 | [test_apk_update_contract.js](../scripts/test_apk_update_contract.js), 真机 |

## 身体测量、饮食营养、公共界面

| ID | 自然语言需求 | 可观察验收条件 | 验收测试 / 覆盖 |
|---|---|---|---|
| MW-AR-037 | 身体肌群图使用清晰的正背面解剖示意，训练部位易于识别。 | 手机窄屏正背图并排；有效组的主目标按区域和相对组数高亮，未训练区域保持灰色；图上点按、图例和键盘选中同步训练详情；动作示意复用图形，失败、过期和未映射的组不冒充有效训练；不改变原始数据。 | [test_browser_smoke.cjs](../scripts/test_browser_smoke.cjs), [test_ui.js](../scripts/test_ui.js), 真机 |

## 睡眠实时分析缓存

| ID | 自然语言需求 | 可观察验收条件 | 验收测试 / 覆盖 |
|---|---|---|---|
| MW-AR-022 | 录音实时保存逐秒声学及 AI 得分。 | 反馈关闭仍保存；每30秒落盘；正常停录直接读实时结果。缺测为 null，反馈屏蔽与意外缺测分开，只有手动操作才重算本机录音。 | [LiveSleepTraceTest.java](../scripts/java_tests/com/z2846852/bodytrace/LiveSleepTraceTest.java), [test_sleep_recording.js](../scripts/test_sleep_recording.js), 真机 |
| MW-AR-024 | 录音中与保存后共用同一张完整声音时间线。 整晚总览显示疑似鼾声密度、实际提醒、以及下方的实测响度柱和当晚门槛，分别点击进入十分钟波形或一分钟触发诊断；无效参数、等待重算、重算失败和零模拟触发均不应切换视图、隐藏实际提醒或丢弃原始记录；仅模拟结果标记为不可用。 | 录音期间显示从开录到当前的声音和已取得的 AI 评分，可跟随近一分钟或点进早些时候。切视图不结束录音；反馈设置收进录音，多晚比较在趋势页。录完保留历史声音图与标记；远景范围带保留极值并显示有效 RMS 趋势；明细显示单一响度柱和当晚门槛，区分实记和回算；实际提醒显示当时的 AI、窗口命中与响度差，缺数据不猜测；刺激对照单独保留。顶部录音控制与下方选中会话相互独立，唯一日期列表纳入正在录制的真实会话，默认展示开录至今整段，共用图层、实播和模拟、AI 得分、鼾声密度、响度、门槛及四档缩放；模拟后台回算并标注覆盖终点，未算不报零。时间线增量刷新并接收迟到得分和实播结果，跟随末端或保持手动定位；录制中可直接查看往夜缓存图、候选和累计，回听禁用；切换日期、迟到的缓存结果和录音结束不得抢走用户选择；疑似鼾声标记按实时 AI 得分显示，不依赖反馈开关，不等同实播；有效录音决定显示纵轴，灰色录音缺口不绘制门槛，也不拉低纵轴；缺测区明确留空，不使用参考线伪装实测数据；背景估计排除明确缺测及长数字静音缺口；刺激双排按时间槽合计；单条显示原计划和确认实播，解释可核实的时长限制。录音页直接显示疑似鼾声累计时长，测试入口可试听声振、手动开启不保存音频的实时监听。录音开始/停止共用一个键；图表上下同步播放/暂停，暂停保留原片段及实际 MediaPlayer 位置。触屏普通横向滑动只平移当前时间窗口，纵向滑动仍滚动页面，双指缩放保留；长按才激活定位游标，随后拖动显示准确时间，不改变音频，松手确认新位置，如有旧播放则停止，点播放才从所选位置回听。明确的事件、缺测与密度条点选保留其原有查看操作。疑似鼾声密度在所有缩放级别保留，按范围自适应分桶，缺测不作为零密度，细节候选仍可查看。分贝门槛图层打开时，历史门槛不可恢复须明确提示；关闭时同时隐藏实测/模拟门槛线及对应图例，保留真实相对响度趋势与 AI 阈值。缺少实际反馈日志应标记未知而不是零次。刷新只读缓存。 真实时钟模式按断档时长保留空白，实时更新新增断点和未恢复的尾部缺测；回听仍用真实媒体偏移，缺测不伪装成静音。明确显示每段缺测真实起止及持续时长；私仓同步保存原有断点，已有断点的旧归档只补传一次，不为无记录时段编造断点。 | [LiveSleepTraceTest.java](../scripts/java_tests/com/z2846852/bodytrace/LiveSleepTraceTest.java), [test_sleep_recording.js](../scripts/test_sleep_recording.js), [test_browser_smoke.cjs](../scripts/test_browser_smoke.cjs), 真机 |
| MW-AR-031 | 夜间锁屏录音不能提前结束或只增长界面计时。暂时无输入时保留原录音会话，标记缺失时间。 | 真机锁屏至少 100 分钟，M4A 持续写入，解锁手动结束并检查音频轨实际时长；整夜再跑 480 分钟。默认关闭的自启动开关只允许系统恢复已主动开始且未结束的录音；每5分钟按实际采样记心跳，麦克风占用、重连另记，日志只在本机。其他应用使用音频时，系统静音、临时无帧或持续全零不释放有效麦克风，不按次数结束；系统释放后同一会话继续。持续全零显示为静音采样，不推断占用原因。只有明确 DEAD_OBJECT 才重建设备；权限或不可恢复错误保留独立中断通知。系统强杀且不重启或通知被禁用时不保证通知。强停后再次打开可继续原记录或停止并保存，稍后也能处理；不自动开麦，标明中断且剔除未录的空档。主动停止与异常原因分别记录，私有分析只同步不足 1 KB 的诊断摘要。 | [test_android_startup_contract.py](../scripts/test_android_startup_contract.py), [test_sleep_startup.js](../scripts/test_sleep_startup.js), [test_sleep_recording.js](../scripts/test_sleep_recording.js), [test_browser_smoke.cjs](../scripts/test_browser_smoke.cjs), [SleepRecoveryTest.java](../scripts/java_tests/com/z2846852/bodytrace/SleepRecoveryTest.java), [SleepRecoveryPolicyTest.java](../scripts/java_tests/com/z2846852/bodytrace/SleepRecoveryPolicyTest.java), [SleepRecordingDfxTest.java](../scripts/java_tests/com/z2846852/bodytrace/SleepRecordingDfxTest.java), 真机 |
| MW-AR-028 | 手机翻转可独立测试；睡眠录音期间额外保存手机翻转时间。 | 不需要先录音或锁屏才能测试，测试结束或超时停止监听。录音期间保存手机方向变化及时间，事后可定位回看。不推断身体姿势、不生成侧睡自报、不调声音或振动。 | [test_sleep_flip.sh](../scripts/test_sleep_flip.sh), [test_browser_smoke.cjs](../scripts/test_browser_smoke.cjs), 真机 |
| MW-AR-029 | 手动归档清理超过 30 天的本机自录音频。 | 必须确认，不处理导入/未知日期/进行中或未完成录音。曲线缺失先补分析；检查事件日志，把所有分块及清单上传或逐字节核验到固定私有库。删前重查版本，仅删除 M4A，保留分析与事件；任何失败或不完整都保留该音频。 | [test_sleep_startup.js](../scripts/test_sleep_startup.js), [test_browser_smoke.cjs](../scripts/test_browser_smoke.cjs), 真机 |

## 手机用量日报

| ID | 自然语言需求 | 可观察验收条件 | 验收测试 / 覆盖 |
|---|---|---|---|
| MW-AR-025 | 独立汇总并同步手机使用时长。 | 不需要录音；默认北京时 05:00 换天，可选 00:00–08:00。带权限、联网时尝试每日同步到已验证的私有 MyHealthData；可关、可重试。每份只含观察到的亮屏与每 App 前台秒数、次日午夜至分界的子计数，不上传事件流水；空白不是零。 | [PhoneUsageTotalsTest.java](../scripts/java_tests/com/z2846852/bodytrace/PhoneUsageTotalsTest.java), 真机 |
| MW-AR-026 | 新增手机用量日报不得导致启动失败。 | Android 网络任务声明必要权限，非核心调度在界面初始化后执行，系统拒绝调度时仅记录警告；覆盖安装保留数据并可冷启动。 | [test_android_startup_contract.py](../scripts/test_android_startup_contract.py), 真机 |

## 本应用功能使用统计

| ID | 自然语言需求 | 可观察验收条件 | 验收测试 / 覆盖 |
|---|---|---|---|
| MW-AR-027 | 独立查看 My Body 最近 7 天主要功能的使用频率，My Plan 汇总四个 App。 | 日志→功能使用统计为独立页，切换日期并区分无记录和明确零次。只有通过私有 My Diary 所有者授权的安装默认开启；其他安装默认关闭。本机计数和私有同步分别可开关。不计恢复页面、重绘、关闭面板或同一页连点；本机仅汇总已知功能键，手动或每日首次打开时同步已结束的天，不涉及录音、训练内容或手机用量的原始数据。 | [test_browser_smoke.cjs](../scripts/test_browser_smoke.cjs), 真机 |
