# 手机用量日报

My Work 的手机用量日报独立于录音；需要 Android「使用情况访问」权限和已连接的私有 MyHealthData。首次打开后安排联网后台任务（Android 可能延迟）；每日首次打开 My Work 以及「声音 → 手机用量日报 → 现在同步」也会补传。只写已结束的日报，尝试补最近七个系统仍有事件的日期；待上传日报保留在本机。关闭每天自动同步会停止安排新上传，不会删除历史。

- 以 Asia/Shanghai 的分界时刻为一天起点；默认 05:00、可选 00:00–08:00。日期是窗口开始所在的日历日。
- `data/phone-usage/YYYY-MM-DD/<device>-<hour>.json`：一机一日一口径一份。改分界后会重新汇总近期系统可读日期；画趋势图时只取一个设备和一个分界，不把不同口径叠加。
- `screen_seconds` 独立统计亮屏；`apps` 是观察到的主要前台 App 时长，列为 `[package, foreground_seconds, foreground_after_midnight_seconds]`。例如抖音 `com.ss.android.ugc.aweme`，小红书 `com.xingin.xhs`。次日午夜到分界的时长是总时长的子集，不另相加；00:00 分界时这一子集为空。
- 锁屏不算进 App，后台播放不当作前台使用；分屏采用最近进入前台的 App，和系统「数字健康」不保证完全一致。缺失日期不是零，已观察日期也可能仅部分覆盖；`truncated` 表示触及扫描上限。不上报事件明细、内容或音频；上传前校验目标仓库 ID 和私有属性。
