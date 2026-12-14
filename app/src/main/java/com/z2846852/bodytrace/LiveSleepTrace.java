package com.z2846852.bodytrace;

import org.json.JSONArray;
import org.json.JSONObject;
import java.util.Arrays;
import java.util.ArrayList;

/** Bounded, recording-relative numeric trace. Missing classifier windows stay
 * null; they are never represented as silent audio or a score of zero. */
final class LiveSleepTrace {
    static final int LIMIT=12*3600;
    final String id;
    final long startedMs;
    private final double[][] data=new double[5][LIMIT];
    private final double[] limits=new double[LIMIT];
    private int limitCount;
    private final boolean[] feedbackMasked=new boolean[LIMIT];
    private int size;
    // A delayed classifier/decision can patch any row already delivered to the
    // chart. Track a cheap per-second revision rather than assuming a fixed lag.
    private final int[] changed=new int[LIMIT];
    private int revision;
    static final int PAGE=1024,EVENT_PAGE=24;
    private static final int MAX_EVENTS=12000;
    private final ArrayList<JSONObject> events=new ArrayList<>();
    private boolean eventsIncomplete;
    private static final String[] COLUMNS={"levels_dbfs","peak_levels_dbfs","short_levels_dbfs",
        "ai_snore_scores","ai_speech_scores","live_loudness_limit_dbfs"};
    private int validSeconds,snoreSeconds,lastMetricSecond=-1;
    private boolean closed;
    LiveSleepTrace(String id){this(id,0L);}
    LiveSleepTrace(String id,long startedMs){
        this.id=id;
        this.startedMs=startedMs;
        for(double[] row:data)Arrays.fill(row,Double.NaN);
        Arrays.fill(limits,Double.NaN);
    }
    /** Restore only the media-backed prefix. A checkpoint can lag the encoder;
     * NaN is important here: unobserved seconds are not quiet, or zero AI scores. */
    synchronized void restore(JSONObject checkpoint,int seconds,String windows){
        if(size!=0||closed||seconds<0||seconds>LIMIT)throw new IllegalArgumentException("断点长度无效");
        size=seconds;
        if(checkpoint!=null&&id.equals(checkpoint.optString("id"))){
            for(int k=0;k<COLUMNS.length;k++){
                JSONArray column=checkpoint.optJSONArray(COLUMNS[k]);
                if(column==null)continue;
                int end=Math.min(size,Math.min(column.length(),checkpoint.optInt("sample_count")));
                for(int i=0;i<end;i++){
                    double value=column.optDouble(i,Double.NaN);
                    if(!Double.isFinite(value))continue;
                    if(k==5){limits[i]=value;limitCount++;}else data[k][i]=value;
                }
            }
        }
        for(int i=0;i<Math.min(windows.length(),size);i++){
            char value=windows.charAt(i);
            if("qQhH".indexOf(value)>=0)observeValidWindow(i,value=='H'||value=='h');
        }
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
            data[3][second]=snore;data[4][second]=speech;changed[second]=++revision;
        }
    }
    static final String LOUDNESS_LIMIT="live_loudness_limit_dbfs";
    synchronized void decisionLimit(int second,double dbfs){
        if(closed||second<0||second>=size||!Double.isFinite(dbfs))return;
        if(!Double.isFinite(limits[second]))limitCount++;
        limits[second]=dbfs;changed[second]=++revision;
    }
    // Count only accepted, valid one-second windows from observeNight.
    // Never estimate duration from a max-pooled chart bin. UI-only; these
    // counters are deliberately not part of the persisted trace schema.
    synchronized void observeValidWindow(int second,boolean hit){
        if(closed||second<=lastMetricSecond||second>=LIMIT)return;
        lastMetricSecond=second;
        validSeconds++;
        if(hit)snoreSeconds++;
    }
    // Only the events used by the chart, not the detailed experiment log.
    // Keep a small immutable projection, never Settings, audio, or clip content.
    private static final String[] EVENT_FIELDS={"kind","offset_ms","detector_offset_ms","time_ms",
        "sound_enabled","vibration","score","volume","sound","threshold","minimum",
        "planned_duration_ms","available","direction","screen_off"};
    private static final String[] PARAM_FIELDS={"trial_id","direct_repeats","completed_sound_copies",
        "sound_completed","soundEnabled","actualSoundMs","soundMsMax","trigger_qualified_seconds",
        "trigger_episodes","trigger_window_seconds","trigger_path","vibrationPattern","vibrationAmplitude"};
    synchronized void observeEvent(JSONObject event){
        if(closed)return;
        switch(event.optString("kind")){
            case "cue": case "planned": case "execution_completed": case "execution_failed":
            case "manual": case "preview": case "feedback_on": case "feedback_off":
            case "phone_flip_monitor": case "phone_flip": break;
            default:return;
        }
        if(events.size()>=MAX_EVENTS){eventsIncomplete=true;return;}
        try{
            JSONObject copy=new JSONObject(event,EVENT_FIELDS);
            JSONObject params=event.optJSONObject("parameters");
            if(params!=null)copy.put("parameters",new JSONObject(params,PARAM_FIELDS));
            events.add(copy);
        }catch(Exception unavailable){eventsIncomplete=true;}
    }
    private static JSONArray numbers(double[] values){
        JSONArray row=new JSONArray();
        for(double v:values)row.put(Double.isFinite(v)?Double.valueOf(v):JSONObject.NULL);
        return row;
    }

    // Copy bounded primitive slices while holding the writer lock. JSON,
    // replay and WebView delivery must never run inside that critical section.
    JSONObject timeline(int from,int seen,int eventFrom)throws Exception{
        int n,start,end,version,valid,hits,eventStart,eventCount;
        boolean partial;
        double[][] rows=new double[COLUMNS.length][];
        JSONObject[] entries;
        synchronized(this){
            n=size;valid=validSeconds;hits=snoreSeconds;version=revision;
            start=Math.min(n,Math.max(0,from));
            if(from>=0&&seen!=revision){
                for(int i=0;i<start;i++)if(changed[i]>seen){start=i;break;}
            }
            end=Math.min(n,start+PAGE);
            eventCount=events.size();eventStart=Math.min(eventCount,Math.max(0,eventFrom));
            partial=eventsIncomplete;
            if(from>=0){
                for(int i=0;i<rows.length;i++)
                    rows[i]=Arrays.copyOfRange(i==5?limits:data[i],start,end);
                entries=events.subList(eventStart,Math.min(eventCount,eventStart+EVENT_PAGE)).toArray(new JSONObject[0]);
            }else entries=null;
        }
        JSONObject out=new JSONObject().put("id",id).put("started_ms",startedMs)
            .put("snore_metrics",new JSONObject().put("valid_seconds",valid).put("snore_seconds",hits))
            .put("sample_count",n).put("limited",n>=LIMIT);
        if(from<0)return out; // Recorder health only while browsing another night.
        for(int i=0;i<rows.length;i++)out.put(COLUMNS[i],numbers(rows[i]));
        JSONArray marks=new JSONArray();
        for(JSONObject entry:entries)marks.put(entry);
        return out.put("from_second",start).put("to_second",end).put("revision",version)
            .put("feedback_from",eventStart).put("feedback_total",eventCount)
            .put("feedback_journal_version",1).put("feedback_events",marks)
            .put("feedback_journal_incomplete",partial);
    }

    JSONObject replayInput(int count,JSONObject params)throws Exception{
        double[] rms,shortRms,scores;
        synchronized(this){
            if(count<=0||count>size)throw new IllegalArgumentException("录音长度已变化");
            rms=Arrays.copyOf(data[0],count);
            shortRms=Arrays.copyOf(data[2],count);
            scores=Arrays.copyOf(data[3],count);
        }
        return params.put("rms",numbers(rms)).put("shortRms",numbers(shortRms)).put("scores",numbers(scores));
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
        if(limitCount>0){
            JSONArray threshold=new JSONArray();
            for(int i=0;i<size;i++)threshold.put(Double.isFinite(limits[i])?Double.valueOf(limits[i]):JSONObject.NULL);
            out.put(LOUDNESS_LIMIT,threshold);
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
        JSONArray thresholds=trace.optJSONArray(LOUDNESS_LIMIT);
        if(thresholds!=null&&thresholds.length()==count)session.put(LOUDNESS_LIMIT,thresholds);
        session.put("ai_model",trace.optString("ai_model"));
        session.put("analysis_source","live_pcm");
        return true;
    }
}
