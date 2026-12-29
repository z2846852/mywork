package com.z2846852.bodytrace;

import org.json.JSONArray;
import org.json.JSONObject;

/** Preserve receipts across optional archive additions. Only real input changes
 * invalidate old receipts; v0.2.455 accidentally appended a missing-file stamp. */
final class SleepArchiveRevision {
    private static final String ABSENT="0:0";
    private SleepArchiveRevision(){}
    // Preserve only the timing evidence from the existing local break journal.
    static JSONArray timelineBreaks(JSONObject meta){
        JSONArray out=new JSONArray(), source=meta.optJSONArray("recording_breaks_v1");
        if(source==null)return out;
        for(int i=0;i<source.length();i++){
            JSONObject item=source.optJSONObject(i);
            if(item==null||item.optLong("offset_ms",-1)<0||item.optLong("gap_ms",-1)<0)continue;
            try{
                JSONObject row=new JSONObject().put("offset_ms",item.getLong("offset_ms")).put("gap_ms",item.getLong("gap_ms"));
                if(item.has("resume_ms"))row.put("resume_ms",item.getLong("resume_ms"));
                if(item.has("clock_changed"))row.put("clock_changed",item.getBoolean("clock_changed"));
                if("pcm_heartbeat".equals(item.optString("source")))row.put("source","pcm_heartbeat");
                out.put(row);
            }catch(org.json.JSONException invalid){/* malformed evidence is not a valid timing point */}
        }
        return out;
    }
    static void attachTimeline(JSONObject snapshot,JSONObject meta)throws org.json.JSONException{
        JSONArray breaks=timelineBreaks(meta);
        if(breaks.length()==0)return;
        snapshot.put("recording_breaks_v1",breaks);
        if(meta.optLong("ended_ms",0)>0)snapshot.put("ended_ms",meta.getLong("ended_ms"));
    }
    static String current(String meta,String envelope,String events,String live,double threshold,boolean hasBreaks){
        return current(meta,envelope,events,live,threshold)+(hasBreaks?"/wall-breaks-v1":"");
    }
    static boolean matches(String receipt,String meta,String envelope,String events,String live,double threshold,boolean hasBreaks){
        return hasBreaks?current(meta,envelope,events,live,threshold,true).equals(receipt):matches(receipt,meta,envelope,events,live,threshold);
    }
    static String current(String meta,String envelope,String events,String live,double threshold){
        String prefix="archive-v2/"+meta+"/"+envelope+"/"+events+"/";
        return prefix+(ABSENT.equals(live)?"":live+"/")+threshold;
    }
    static boolean matches(String receipt,String meta,String envelope,String events,String live,double threshold){
        if(current(meta,envelope,events,live,threshold).equals(receipt))return true;
        // A v455 receipt may have been successfully saved with the extra absent
        // segment. Accept only this exact equivalent, never a changed input.
        return ABSENT.equals(live)&&("archive-v2/"+meta+"/"+envelope+"/"+events+"/"+ABSENT+"/"+threshold).equals(receipt);
    }
}
