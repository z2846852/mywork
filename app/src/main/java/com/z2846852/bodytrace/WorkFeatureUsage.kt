package com.z2846852.bodytrace

import android.content.Context
import com.z2846852.mykit.FeatureUsage
import com.z2846852.mykit.FeatureUsageHost
import com.z2846852.mykit.FeatureUsageSync
import org.json.JSONObject
import org.json.JSONArray
import java.time.LocalDate
import java.util.function.Consumer

/** First-party counters; whitelist labels only, never read device-wide usage or health data. */
internal object WorkFeatureUsage {
    enum class Event(private val stableKey: String) : FeatureUsage.Feature {
        TRAINING_SAVE("training_save"),
        TRAINING_TRENDS("training_trends"),
        SLEEP_RECORDING("sleep_recording"),
        SLEEP_TRENDS("sleep_trends"),
        VOICE_OPEN("voice_open"),
        PHONE_REPORT_OPEN("phone_report_open");
        override fun key() = stableKey
    }

    private var shared: FeatureUsageHost<Event>? = null
    @Synchronized private fun host(context: Context): FeatureUsageHost<Event> =
        shared ?: FeatureUsageHost(context.applicationContext, Event::class.java, FeatureUsageSync.App.WORK)
            .also { shared = it }

    private fun record(context:Context,event:Event) {
        // Optional counters cannot turn a successful primary action into an error.
        runCatching { host(context).record(event) }
    }
    @JvmStatic fun recordingStarted(context:Context) = record(context,Event.SLEEP_RECORDING)
    @JvmStatic fun trainingSaved(context:Context) = record(context,Event.TRAINING_SAVE)

    @JvmStatic fun openedByUser(context:Context, id:String?) {
        val event=when(id) {
            "training_trends" -> Event.TRAINING_TRENDS
            "sleep_trends" -> Event.SLEEP_TRENDS
            "voice_open" -> Event.VOICE_OPEN
            "phone_report_open" -> Event.PHONE_REPORT_OPEN
            else -> return
        }
        record(context,event)
    }

    @JvmStatic fun onOpen(context:Context, token:String?) {
        runCatching { host(context).onOpen(token.orEmpty()) }
    }

    private fun state(s:FeatureUsageHost.State,status:String):JSONObject{
        val today=LocalDate.now()
        val recent=JSONArray()
        for(offset in 0L..6L){
            val day=today.minusDays(offset)
            val counts=s.days[day] ?: continue
            val row=JSONObject()
            for(event in Event.values()){
                counts[event.key()]?.let{row.put(event.key(),it)}
            }
            recent.put(JSONObject().put("date",day.toString()).put("counts",row))
        }
        return JSONObject().put("type","feature_usage_status")
            .put("enabled",s.enabled).put("cloud",s.syncEnabled)
            .put("last_check",s.lastChecked?.toString().orEmpty()).put("message",status)
            .put("today",today.toString()).put("recent",recent)
    }
    private fun result(reply:Consumer<JSONObject>, status:String):(Result<FeatureUsageHost.State>)->Unit = { r ->
        r.fold({reply.accept(state(it,status))},{reply.accept(failure("无法读取或保存本机统计设置"))})
    }
    @JvmStatic fun snapshot(context:Context, reply:Consumer<JSONObject>) =
        host(context).snapshot(result(reply,""))
    @JvmStatic fun setCollection(context:Context, enabled:Boolean, reply:Consumer<JSONObject>) =
        host(context).setCollection(enabled,result(reply,if(enabled)"已开启本机统计" else "已停止本机统计与同步"))
    @JvmStatic fun setCloud(context:Context, enabled:Boolean, reply:Consumer<JSONObject>) =
        host(context).setCloudSync(enabled,result(reply,if(enabled)"已开启私有同步" else "已停止私有同步"))

    @JvmStatic fun sync(context:Context, token:String?, reply:Consumer<JSONObject>) {
        if(token.isNullOrBlank()){
            reply.accept(failure("请先设置可写入私有 My Diary 的 GitHub PAT"));return
        }
        host(context).syncNow(token) { r ->
            r.fold({ (settings,outcome) ->
                val note=when(outcome){
                    FeatureUsageSync.WriteResult.UPLOADED->"已同步到私有 My Diary"
                    FeatureUsageSync.WriteResult.UNCHANGED->"已是最新"
                    FeatureUsageSync.WriteResult.NO_COMPLETED_DAYS->"没有已结束的统计日，今天的数据会留在本机"
                }
                reply.accept(state(settings,note))
            },{reply.accept(failure("同步失败，数据仍在本机。请检查网络和 PAT 是否有私有 My Diary 的读写权限。"))})
        }
    }
    private fun failure(message:String)=JSONObject().put("type","feature_usage_status").put("message",message)
}
