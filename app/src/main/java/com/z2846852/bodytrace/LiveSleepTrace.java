package com.z2846852.bodytrace;

import org.json.JSONArray;
import org.json.JSONObject;
import java.util.Arrays;

/** Bounded, recording-relative numeric trace. Missing classifier windows stay
 * null; they are never represented as silent audio or a score of zero. */
final class LiveSleepTrace {
    static final int LIMIT=12*3600;
    final String id;
    final long startedMs;
    private final double[][] data=new double[5][LIMIT];
    private final boolean[] feedbackMasked=new boolean[LIMIT];
    private int size;
    private boolean closed;
    LiveSleepTrace(String id){this(id,0L);}
    LiveSleepTrace(String id,long startedMs){
        this.id=id;
        this.startedMs=startedMs;
        for(double[] row:data)Arrays.fill(row,Double.NaN);
    }
    synchronized int addEnvelope(double rms,double peak,double shortRms){
        if(closed||size>=LIMIT)return size;
        data[0][size]=rms;data[1][size]=peak;data[2][size]=shortRms;
        return ++size;
    }
    synchronized void maskFeedback(int second){
        if(!closed&&second>=0&&second<size)feedbackMasked[second]=true;
    }
    synchronized void score(int second,double snore,double speech,boolean muted){
        if(closed||second<0||second>=size||muted)return;
        if(Double.isFinite(snore)&&Double.isFinite(speech)){
            data[3][second]=snore;data[4][second]=speech;
        }
    }
    // -1: full session as peak-preserving bins. -2: trailing minute.
    // Nonnegative: fixed minute at this recording-relative second.
    synchronized JSONObject overview(int range)throws Exception{
        int end=size, start=range==-1?0:range==-2?Math.max(0,end-60):
            Math.min(Math.max(0,end-1),Math.max(0,range));
        if(range>=0)end=Math.min(end,start+60);
        int stride=Math.max(1,(end-start+359)/360);
        JSONArray levels=new JSONArray(),peaks=new JSONArray(),scores=new JSONArray();
        for(int at=start;at<end;at+=stride){
            double level=Double.NEGATIVE_INFINITY,peak=level,score=level;
            for(int i=at;i<Math.min(at+stride,end);i++){
                if(Double.isFinite(data[0][i]))level=Math.max(level,data[0][i]);
                if(Double.isFinite(data[1][i]))peak=Math.max(peak,data[1][i]);
                if(Double.isFinite(data[3][i]))score=Math.max(score,data[3][i]);
            }
            levels.put(Double.isFinite(level)?Double.valueOf(level):JSONObject.NULL);
            peaks.put(Double.isFinite(peak)?Double.valueOf(peak):JSONObject.NULL);
            scores.put(Double.isFinite(score)?Double.valueOf(score):JSONObject.NULL);
        }
        return new JSONObject().put("id",id).put("started_ms",startedMs)
            .put("sample_count",size).put("from_second",start).put("to_second",end)
            .put("seconds_per_bin",stride).put("levels",levels).put("peaks",peaks)
            .put("scores",scores).put("limited",size>=LIMIT);
    }

    synchronized JSONObject snapshot(boolean finish)throws Exception{
        if(finish)closed=true;
        JSONObject out=new JSONObject().put("id",id).put("schema_version",1)
            .put("analysis_source","live_pcm").put("sample_period_seconds",1)
            .put("sample_count",size).put("ai_model",SleepYamnetClassifier.MODEL_NAME);
        String[] keys={"levels_dbfs","peak_levels_dbfs","short_levels_dbfs","ai_snore_scores","ai_speech_scores"};
        int missing=0,suppressed=0;
        for(int i=0;i<size;i++){
            boolean valid=true;for(double[] row:data)valid&=Double.isFinite(row[i]);
            if(!valid){missing++;if(feedbackMasked[i])suppressed++;}
        }
        for(int k=0;k<keys.length;k++){
            JSONArray row=new JSONArray();
            for(int i=0;i<size;i++)row.put(Double.isFinite(data[k][i])?Double.valueOf(data[k][i]):JSONObject.NULL);
            out.put(keys[k],row);
        }
        return out.put("missing_seconds",missing).put("feedback_masked_seconds",suppressed)
            .put("complete",size>0&&missing==0).put("finalized",finish);
    }

    // An aligned trace is usable even when it has intentionally masked or
    // genuinely missing scores. Keep nulls rather than rereading the audio.
    static boolean applyTo(JSONObject session,JSONObject trace)throws Exception{
        int count=trace.optInt("sample_count",0);
        if(count<=0||count>LIMIT||!session.optString("id").equals(trace.optString("id","?")))return false;
        String[] keys={"levels_dbfs","peak_levels_dbfs","short_levels_dbfs","ai_snore_scores","ai_speech_scores"};
        for(String key:keys){
            JSONArray row=trace.optJSONArray(key);
            if(row==null||row.length()!=count)return false;
        }
        for(String key:keys)session.put(key,trace.get(key));
        session.put("ai_model",trace.optString("ai_model"));
        session.put("analysis_source","live_pcm");
        return true;
    }
}
