package com.z2846852.bodytrace;

import org.json.JSONObject;
import org.json.JSONException;

/** Bounded per-recording diagnostics. Only the allowlisted projection leaves the device. */
final class SleepRecordingDfx {
    static final String KEY="recording_end_v1";
    static final String LOCAL="recording_dfx_local";
    static final String APP="app_button", NOTIFICATION="notification_button", NONE="none";
    static final String NORMAL="user_stop", PROCESS_EXIT="process_exit", UNKNOWN="unknown";
    private SleepRecordingDfx(){}

    // Monotonic clock for missing time, sample count for digital silence.
    // Never use the displayed dB floor to decide whether the mic is alive.
    static final class Heartbeat {
        long last, retryAt, zeroSamples, maxIdle, longestZero, firstFault=-1;
        int attempts, failures;
        boolean saver,powerKnown;
        int battery=-1;
        Heartbeat(long now){last=now;}
        boolean stalled(long now,int count){
            maxIdle=Math.max(maxIdle,now-last);
            return count<0 || (count==0 && now-last>=10_000);
        }
        boolean accept(long now,short[] pcm,int count,int rate){
            last=now;
            failures=0;
            for(int i=0;i<count;i++){
                if(pcm[i]!=0)zeroSamples=0;
                else zeroSamples++;
                longestZero=Math.max(longestZero,zeroSamples);
            }
            return zeroSamples>=30L*rate && now>=retryAt;
        }
        boolean retry(long now,boolean silent){
            if(!silent && failures>=3)return false;
            if(!silent)failures++;
            attempts++;
            retryAt=now+300_000;
            return true;
        }
    }

    static boolean manual(String source){return APP.equals(source)||NOTIFICATION.equals(source);}
    static String outcome(String source,boolean destroyed,boolean limit){
        return manual(source)?NORMAL:destroyed?"service_destroyed":limit?"duration_limit":UNKNOWN;
    }
    static String failure(String stage){
        switch(stage){
            case "mic_open": return "mic_start_failed";
            case "mic_read": return "mic_read_failed";
            case "encoder_open": return "encoder_start_failed";
            case "encoder_write": return "encoder_write_failed";
            case "encoder_finish": return "audio_finalize_failed";
            default: return "recording_error";
        }
    }
    static boolean completed(String reason,boolean finalized,long bytes){
        return finalized&&bytes>1024&&(NORMAL.equals(reason)||"duration_limit".equals(reason));
    }
    static JSONObject end(String origin,String reason,long pcmMs,boolean finalized)throws JSONException {
        return new JSONObject().put("v",1).put("stop_origin",manual(origin)?origin:NONE)
            .put("user_stop_requested",manual(origin)).put("reason",allowedReason(reason)).put("pcm_ms",boundedMs(pcmMs))
            .put("audio_finalized",finalized);
    }
    private static long boundedMs(long duration){return Math.min(48L*3600_000,Math.max(0,duration));}
    private static String allowedReason(String reason){
        switch(reason){
            case NORMAL: case PROCESS_EXIT: case "service_destroyed": case "duration_limit":
            case "mic_start_failed": case "mic_read_failed": case "encoder_start_failed":
            case "encoder_write_failed": case "audio_finalize_failed": case "empty_audio":
            case "recording_error": return reason;
            default: return UNKNOWN;
        }
    }
    static JSONObject publicSummary(JSONObject data)throws JSONException {
        JSONObject raw=data.optJSONObject(KEY);
        if(raw==null||raw.optInt("v")!=1)return null;
        JSONObject out=end(raw.optString("stop_origin"),raw.optString("reason"),
            raw.optLong("pcm_ms"),raw.optBoolean("audio_finalized"));
        for(String key:new String[]{"segment_wall_ms","max_idle_ms","longest_zero_ms","first_fault_offset_ms"})
            if(raw.has(key))out.put(key,boundedMs(raw.optLong(key)));
        if(raw.has("mic_restarts"))out.put("mic_restarts",Math.min(9999,Math.max(0,raw.optInt("mic_restarts"))));
        if(raw.has("power_save_at_fault"))out.put("power_save_at_fault",raw.optBoolean("power_save_at_fault"));
        int battery=raw.optInt("battery_at_fault",-1);
        if(battery>=0&&battery<=100)out.put("battery_at_fault",battery);
        if(raw.optBoolean("saved_after_interruption"))out.put("saved_after_interruption",true);
        org.json.JSONArray breaks=data.optJSONArray("recording_breaks_v1");
        if(breaks!=null&&breaks.length()>0){
            out.put("interruption_count",breaks.length());
            JSONObject last=breaks.optJSONObject(breaks.length()-1);
            JSONObject previous=last!=null?last.optJSONObject("previous_end"):null;
            if(previous!=null)out.put("last_interruption",allowedReason(previous.optString("reason")));
        }
        if(raw.has("android_exit_code")){
            int code=raw.optInt("android_exit_code",-1);
            if(code>=0&&code<=64)out.put("android_exit_code",code);
        }
        JSONObject local=data.optJSONObject(LOCAL);
        if(local!=null){
            if(local.has("battery_exempt"))out.put("battery_exempt",local.optBoolean("battery_exempt"));
            if(local.has("wake_lock_held"))out.put("wake_lock_held",local.optBoolean("wake_lock_held"));
            int code=local.optInt("app_version_code",0);
            if(code>0)out.put("app_version_code",code);
        }
        return out;
    }

    // Never let a cleanup callback substitute for a successful container close.
    static void finishContainer(boolean trackStarted,Runnable stop,Runnable cleanup){
        try{
            if(!trackStarted)throw new IllegalStateException("AAC没有可封装的音频轨");
            stop.run();
        }finally{cleanup.run();}
    }
}
