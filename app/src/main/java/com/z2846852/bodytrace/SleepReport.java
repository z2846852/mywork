package com.z2846852.bodytrace;

import org.json.JSONArray;
import org.json.JSONObject;

/** Bounded, read-only projection for clipboard sharing; never used for storage/sync. */
final class SleepReport {
    private SleepReport() {}
    static final int MAX_RESPONSES=100;
    static final int MAX_HOURS=24;
    private static Object value(JSONObject o,String key){
        return o==null||o.isNull(key)?JSONObject.NULL:o.opt(key);
    }
    private static JSONObject fields(JSONObject o,String... keys)throws Exception{
        JSONObject out=new JSONObject();
        for(String k:keys)out.put(k,value(o,k));
        return out;
    }
    private static Integer count(JSONObject o,String key){
        if(o==null||o.isNull(key))return null;
        Object v=o.opt(key);
        if(!(v instanceof Number))return null;
        double n=((Number)v).doubleValue();
        return Double.isFinite(n)&&n>=0&&n<=Integer.MAX_VALUE&&n==Math.rint(n)?(int)n:null;
    }
    private static JSONObject channels(JSONObject m)throws Exception{
        Integer a=count(m,"sound_count"),b=count(m,"vibration_count"),c=count(m,"mixed_count");
        JSONObject out=new JSONObject();
        if(a==null||b==null||c==null||c>a||c>b||(long)a+b-c>Integer.MAX_VALUE)
            return out.put("total",JSONObject.NULL).put("sound_only",JSONObject.NULL)
                .put("vibration_only",JSONObject.NULL).put("mixed",JSONObject.NULL);
        return out.put("total",a+b-c).put("sound_only",a-c)
            .put("vibration_only",b-c).put("mixed",c);
    }
    static JSONObject compact(JSONObject snapshot)throws Exception{
        JSONObject out=fields(snapshot,"session_id","date","timezone","date_basis","duration_is_lower_bound","sleep_quality");
        out.put("report_version",1).put("duration_seconds",snapshot.optLong("duration_ms")/1000);
        out.put("start",java.time.Instant.ofEpochMilli(snapshot.getLong("started_ms"))
            .atZone(java.time.ZoneId.of("Asia/Shanghai")).toOffsetDateTime().toString());
        JSONObject m=snapshot.optJSONObject("snore_metrics");
        if(m==null)out.put("candidate",JSONObject.NULL);
        else {
            JSONObject candidate=fields(m,"valid_seconds","snore_seconds","episodes","armed_seconds","silent_seconds");
            candidate.put("source",m.optString("source","realtime"));
            if(m.has("threshold"))candidate.put("threshold",value(m,"threshold"));
            out.put("candidate",candidate);
        }
        out.put("interventions",channels(m));
        JSONArray hourly=m==null?null:m.optJSONArray("hourly");
        JSONArray hours=new JSONArray();
        if(hourly!=null)for(int i=0;i<Math.min(hourly.length(),MAX_HOURS);i++){
            JSONObject h=hourly.optJSONObject(i);
            if(h==null)continue;
            hours.put(new JSONArray().put(h.optLong("offset_seconds",i*3600L))
                .put(value(h,"valid_seconds")).put(value(h,"snore_seconds")).put(value(h,"episodes")));
        }
        out.put("hour_columns","offset_s,valid_s,snore_s,segments").put("hours",hours)
            .put("hours_omitted",hourly==null?0:Math.max(0,hourly.length()-MAX_HOURS));
        JSONObject report=snapshot.optJSONObject("feedback_report_v1");
        if(report==null)out.put("policy",JSONObject.NULL);
        else{
            JSONObject policy=fields(report,"rule_version","armed_valid_seconds","armed_qualified_seconds",
                "silent_valid_seconds","silent_qualified_seconds","unknown_seconds");
            JSONObject counts=report.optBoolean("journal_present")?report.optJSONObject("event_counts"):null;
            policy.put("outcomes",counts==null?JSONObject.NULL:fields(counts,"planned","cue",
                "execution_completed","execution_failed","v5_stopped","v5_continued","v5_incomplete","v6_stopped","v6_continued","v6_incomplete","self_report","other_outcome"));
            out.put("policy",policy);
        }
        // Match recorded response windows by exact stored offset and policy outcomes by trial id.
        // Never reconstruct missing observations from a settings change or a nearby cue.
        java.util.Map<Long,JSONObject> cues=new java.util.LinkedHashMap<>();
        java.util.Map<String,JSONObject> outcomes=new java.util.HashMap<>();
        JSONArray events=snapshot.optJSONArray("events");
        if(events!=null)for(int i=0;i<events.length();i++){
            JSONObject e=events.optJSONObject(i);if(e==null)continue;
            if("cue".equals(e.optString("kind"))&&e.has("offset_ms"))cues.putIfAbsent(e.optLong("offset_ms"),e);
            if("trial_outcome".equals(e.optString("kind"))&&!e.optString("trial_id").isEmpty())
                outcomes.put(e.optString("trial_id"),e);
        }
        JSONArray responses=m==null?null:m.optJSONArray("responses");
        java.util.Map<Long,JSONObject> observed=new java.util.HashMap<>();
        if(responses!=null)for(int i=0;i<responses.length();i++){
            JSONObject r=responses.optJSONObject(i);
            if(r!=null&&r.has("offset_ms"))observed.putIfAbsent(r.optLong("offset_ms"),r);
        }
        java.util.Set<Long> offsets=new java.util.TreeSet<>(cues.keySet());
        offsets.addAll(observed.keySet());
        JSONArray rows=new JSONArray();
        for(long offset:offsets){
            if(rows.length()>=MAX_RESPONSES)break;
            JSONObject r=observed.get(offset),e=cues.get(offset);
            JSONObject p=e==null?null:e.optJSONObject("parameters");
            boolean sound=r!=null?r.optBoolean("sound"):e!=null&&e.optBoolean("sound_enabled");
            boolean vib=r!=null?r.optBoolean("vibration"):e!=null&&e.optBoolean("vibration");
            String mode=sound?(vib?"mixed":"sound"):(vib?"vibration":"unknown");
            JSONObject outcome=p==null?null:outcomes.get(p.optString("trial_id"));
            rows.put(new JSONArray().put(offset/1000).put(mode)
                .put(r!=null&&r.optBoolean("observed")?value(r,"quiet_seconds"):JSONObject.NULL)
                .put(value(r,"censored")).put(sound?value(e,"volume"):JSONObject.NULL)
                .put(vib?value(p,"vibrationAmplitude"):JSONObject.NULL)
                .put(value(p,"direct_gain_percent")).put(value(outcome,"result"))
                .put(value(outcome,"observation_schema")));
        }
        out.put("response_columns","offset_s,mode,observed_quiet_s,censored,volume_pct,vibration_pct,gain_pct,policy_result,policy_version")
            .put("responses",responses==null&&cues.isEmpty()?JSONObject.NULL:rows)
            .put("responses_omitted",Math.max(0,offsets.size()-MAX_RESPONSES));
        JSONObject w=snapshot.optJSONObject("wearable_review_v1");
        out.put("wearable",w==null?JSONObject.NULL:fields(w,"coverage_start","coverage_end","uncertainty_seconds","sleep_score","sleep_minutes","baseline_bpm"));
        out.put("note","候选非临床诊断；未检出不等于止鼾或未觉醒；截断只影响分享，完整数据保留。");
        return out;
    }
}
