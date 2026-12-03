package com.z2846852.bodytrace;

import org.json.JSONArray;
import org.json.JSONObject;

public final class SleepReportTest {
    private static void check(boolean ok,String message){if(!ok)throw new AssertionError(message);}
    public static void main(String[] args)throws Exception{
        JSONObject m=new JSONObject().put("valid_seconds",21600).put("snore_seconds",1800)
            .put("episodes",600).put("sound_count",42).put("vibration_count",42).put("mixed_count",42);
        JSONArray responses=new JSONArray(),hours=new JSONArray();
        for(int i=0;i<150;i++)responses.put(new JSONObject().put("offset_ms",i*60000L)
            .put("sound",true).put("vibration",true).put("observed",i!=0).put("quiet_seconds",0).put("censored",true));
        for(int i=0;i<30;i++)hours.put(new JSONObject().put("offset_seconds",i*3600).put("valid_seconds",3600).put("snore_seconds",15).put("episodes",5));
        m.put("responses",responses).put("hourly",hours);
        JSONObject input=new JSONObject().put("session_id","synthetic").put("date","2026-01-01")
            .put("started_ms",1767225600000L).put("duration_ms",21600000L).put("snore_metrics",m)
            .put("snore_windows_v1","H".repeat(24000)).put("trigger_diagnostics_v1",new JSONObject().put("qualified_windows_v1","H".repeat(24000)))
            .put("comparison_metrics",m).put("events",responses);
        String original=input.toString();
        JSONObject out=SleepReport.compact(input),channels=out.getJSONObject("interventions");
        check(channels.getInt("total")==42&&channels.getInt("mixed")==42&&channels.getInt("sound_only")==0&&channels.getInt("vibration_only")==0,"mixed channels must not count three times");
        check(out.getJSONArray("responses").length()==100&&out.getInt("responses_omitted")==50,"response limit");
        check(out.getJSONArray("hours").length()==24&&out.getInt("hours_omitted")==6,"hour limit");
        check(out.getJSONArray("responses").getJSONArray(0).isNull(2),"missing observation must not mean zero");
        check(out.getJSONArray("responses").getJSONArray(1).getInt(2)==0,"observed zero preserved");
        check(!out.has("events")&&!out.has("comparison_metrics")&&!out.has("trigger_diagnostics_v1")&&!out.has("snore_windows_v1"),"no raw or duplicate data");
        check(out.toString().length()<9000,"compact clipboard budget for long recording");
        check(original.equals(input.toString()),"read-only projection");
        m.put("sound_count",JSONObject.NULL);
        check(SleepReport.compact(input).getJSONObject("interventions").isNull("total"),"unknown channel counts");
        m.put("sound_count",2).put("vibration_count",1).put("mixed_count",3);
        check(SleepReport.compact(input).getJSONObject("interventions").isNull("total"),"invalid overlapping counts");
        m.put("sound_count",10).put("vibration_count",8).put("mixed_count",5);
        channels=SleepReport.compact(input).getJSONObject("interventions");
        check(channels.getInt("total")==13&&channels.getInt("sound_only")==5&&channels.getInt("vibration_only")==3,"mixed and independent channels");
        input.put("events",new JSONArray().put(new JSONObject().put("kind","cue")
            .put("offset_ms",60000L).put("sound_enabled",true).put("vibration",true)
            .put("volume",25).put("parameters",new JSONObject().put("trial_id","synthetic-trial")
                .put("vibrationAmplitude",30).put("direct_gain_percent",50)))
            .put(new JSONObject().put("kind","trial_outcome").put("trial_id","synthetic-trial")
                .put("result","continued").put("observation_schema",6)));
        out=SleepReport.compact(input);
        JSONArray row=out.getJSONArray("responses").getJSONArray(1);
        check(row.getInt(4)==25&&row.getInt(5)==30&&row.getInt(6)==50,"cue parameters retained");
        check(row.getString(7).equals("continued")&&row.getInt(8)==6,"versioned outcome joined");
        input.remove("events");
        input.remove("snore_metrics");
        out=SleepReport.compact(input);
        check(out.isNull("candidate")&&out.isNull("responses"),"missing metrics preserved");
        System.out.println("SleepReportTest passed");
    }
}
