package com.z2846852.bodytrace;

import org.json.JSONArray;
import org.json.JSONObject;

/** Only actual media advances the player. Wall-clock discontinuities are separate. */
final class RecordingBreaks {
    static final String KEY="recording_breaks_v1";
    static final String CHECKPOINT="aac_checkpoint_v1";
    static final long MAX_MS=12L*3600*1000;
    private RecordingBreaks(){}

    static boolean pending(JSONObject s,boolean owned,long journalLength){
        return !owned&&journalLength>0&&s.optBoolean(CHECKPOINT)
            &&"interrupted".equals(s.optString("status"))&&"local-microphone".equals(s.optString("source"));
    }

    static boolean canResume(JSONObject s,long durationMs){
        JSONObject end=s.optJSONObject(SleepRecordingDfx.KEY);
        return durationMs>0&&durationMs<MAX_MS&&!s.optBoolean("recovery_save_requested")&&end!=null
            &&!end.optBoolean("user_stop_requested")&&!SleepRecordingDfx.manual(end.optString("stop_origin"))
            &&!"duration_limit".equals(end.optString("reason"));
    }

    static long gapTotal(JSONObject s){
        JSONArray items=s.optJSONArray(KEY);
        long gap=0;
        if(items!=null)for(int i=0;i<items.length();i++){
            JSONObject item=items.optJSONObject(i);
            if(item!=null)gap+=Math.max(0,item.optLong("gap_ms"));
        }
        return gap;
    }

    static JSONArray resume(JSONObject s,long durationMs,long now)throws Exception {
        if(!canResume(s,durationMs))throw new IllegalStateException("此断点只能停止并保存");
        JSONArray items=s.optJSONArray(KEY);
        if(items==null)items=new JSONArray();
        long gap=now-(s.getLong("started_ms")+durationMs+gapTotal(s));
        JSONObject last=SleepRecordingDfx.publicSummary(s);
        items.put(new JSONObject().put("offset_ms",durationMs).put("gap_ms",Math.max(0,gap))
            .put("clock_changed",gap<0).put("resume_ms",now).put("previous_end",last));
        s.put(KEY,items).put("status","recording").put("checkpoint_duration_ms",durationMs);
        for(String field:new String[]{"ended_ms","duration_ms","duration_is_lower_bound","error",
                "levels_cached","envelope_seconds","audio_bytes","analysis_source",SleepRecordingDfx.KEY})
            s.remove(field);
        return items;
    }

    static String prefix(String original,int seconds){
        return original.substring(0,Math.min(seconds,original.length()));
    }
}
