package com.z2846852.bodytrace;

import org.json.JSONArray;
import org.json.JSONObject;
import java.util.Arrays;

/** Bounded, recording-relative numeric trace. Missing classifier windows stay
 * null; they are never represented as silent audio or a score of zero. */
final class LiveSleepTrace {
    static final int LIMIT=12*3600;
    final String id;
    private final double[][] data=new double[5][LIMIT];
    private int size;
    private boolean closed;
    LiveSleepTrace(String id){
        this.id=id;
        for(double[] row:data)Arrays.fill(row,Double.NaN);
    }
    synchronized int addEnvelope(double rms,double peak,double shortRms){
        if(closed||size>=LIMIT)return size;
        data[0][size]=rms;data[1][size]=peak;data[2][size]=shortRms;
        return ++size;
    }
    synchronized void score(int second,double snore,double speech,boolean muted){
        if(closed||second<0||second>=size||muted)return;
        if(Double.isFinite(snore)&&Double.isFinite(speech)){
            data[3][second]=snore;data[4][second]=speech;
        }
    }
    synchronized JSONObject snapshot(boolean finish)throws Exception{
        if(finish)closed=true;
        JSONObject out=new JSONObject().put("id",id).put("schema_version",1)
            .put("analysis_source","live_pcm").put("sample_period_seconds",1)
            .put("sample_count",size).put("ai_model",SleepYamnetClassifier.MODEL_NAME);
        String[] keys={"levels_dbfs","peak_levels_dbfs","short_levels_dbfs","ai_snore_scores","ai_speech_scores"};
        int missing=0;
        for(int i=0;i<size;i++){
            boolean valid=true;for(double[] row:data)valid&=Double.isFinite(row[i]);
            if(!valid)missing++;
        }
        for(int k=0;k<keys.length;k++){
            JSONArray row=new JSONArray();
            for(int i=0;i<size;i++)row.put(Double.isFinite(data[k][i])?Double.valueOf(data[k][i]):JSONObject.NULL);
            out.put(keys[k],row);
        }
        return out.put("missing_seconds",missing).put("complete",size>0&&missing==0).put("finalized",finish);
    }
}
