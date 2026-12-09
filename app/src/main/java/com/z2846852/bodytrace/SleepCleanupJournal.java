package com.z2846852.bodytrace;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileInputStream;
import java.io.InputStreamReader;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.security.DigestInputStream;
import java.security.MessageDigest;
import java.util.HashMap;
import java.util.Iterator;
import java.util.Map;
import org.json.JSONObject;

/** Strict journal check for irreversible local audio cleanup (not normal best-effort playback). */
final class SleepCleanupJournal {
    private static final long MAX_BYTES=25_000_000L;
    private static IllegalStateException incomplete(){
        return new IllegalStateException("原始事件日志缺失或不完整，保留声音");
    }
    private static final class Evidence {
        final Map<String,Integer> kinds=new HashMap<>();
        int sound,vibration,mixed,rows;
        String sha="";
    }
    static String fingerprint(File journal)throws Exception{
        return inspect(journal).sha;
    }
    private static Evidence inspect(File journal)throws Exception{
        Evidence e=new Evidence();
        if(!journal.isFile())return e;
        if(journal.length()>MAX_BYTES)throw incomplete();
        MessageDigest hash=MessageDigest.getInstance("SHA-256");
        try(BufferedReader in=new BufferedReader(new InputStreamReader(
                new DigestInputStream(new FileInputStream(journal),hash),
                StandardCharsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT)
                    .onUnmappableCharacter(CodingErrorAction.REPORT)))){
            String line;
            while((line=in.readLine())!=null){
                if(line.trim().isEmpty())continue;
                JSONObject row=new JSONObject(line);
                String kind=row.optString("kind");
                if(row.optLong("offset_ms",-1)<0||kind.isEmpty())throw incomplete();
                e.rows++;
                if("cue".equals(kind)){
                    JSONObject p=row.optJSONObject("parameters");
                    boolean a=p!=null&&p.optInt("actualSoundMs")>0;
                    boolean b=p!=null&&p.optInt("actualVibrationMs")>0;
                    if(a)e.sound++;
                    if(b)e.vibration++;
                    if(a&&b)e.mixed++;
                }
                if("trial_outcome".equals(kind)){
                    String result=row.optString("result");
                    int version=row.optInt("observation_schema");
                    kind=(version==5||version==6)&&("stopped".equals(result)||"continued".equals(result)||"incomplete".equals(result))
                        ?"v"+version+"_"+result:"other_outcome";
                }
                e.kinds.put(kind,e.kinds.getOrDefault(kind,0)+1);
            }
        }
        StringBuilder hex=new StringBuilder(64);
        for(byte b:hash.digest())hex.append(Character.forDigit((b>>>4)&15,16)).append(Character.forDigit(b&15,16));
        e.sha=hex.toString();
        return e;
    }
    static void verify(File journal,JSONObject metadata)throws Exception{
        if(metadata.optBoolean("feedback_journal_incomplete"))throw incomplete();
        Evidence e=inspect(journal);
        boolean current=metadata.optInt("feedback_journal_version")>0;
        JSONObject report=metadata.optJSONObject("feedback_report_v1");
        if((current||(report!=null&&report.optBoolean("journal_present")))&&e.rows==0)throw incomplete();
        // Every local recording with this journal version emits a start marker.
        if(current&&e.kinds.getOrDefault("feedback_on",0)==0)throw incomplete();
        String sealed=metadata.optString("feedback_journal_sha256","");
        if(!sealed.isEmpty()&&!sealed.equals(e.sha))throw incomplete();
        JSONObject counts=report==null?null:report.optJSONObject("event_counts");
        if(counts!=null){
            for(Iterator<String> it=counts.keys();it.hasNext();){
                String kind=it.next();
                if(counts.optInt(kind,0)>e.kinds.getOrDefault(kind,0))throw incomplete();
            }
        }
        JSONObject metrics=metadata.optJSONObject("snore_metrics");
        if(metrics!=null&&(metrics.optInt("sound_count")>e.sound||metrics.optInt("vibration_count")>e.vibration||
                metrics.optInt("mixed_count")>e.mixed))throw incomplete();
    }
    private SleepCleanupJournal(){}
}
