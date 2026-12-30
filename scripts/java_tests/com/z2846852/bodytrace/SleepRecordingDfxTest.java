package com.z2846852.bodytrace;

import org.json.JSONObject;
import java.nio.charset.StandardCharsets;

public final class SleepRecordingDfxTest {
    private static void check(boolean ok,String label){if(!ok)throw new AssertionError(label);}
    public static void main(String[] args)throws Exception{
        SleepRecordingDfx.Heartbeat h=new SleepRecordingDfx.Heartbeat(100);
        check(!h.noProgress(10099)&&h.noProgress(10100),"no frames timeout is a diagnostic status");
        short[] quiet={0,1,0,-1};
        for(int i=0;i<60;i++)check(!h.accept(20000+i*1000,quiet,4,4),"quiet is valid");
        short[] zeros=new short[4];
        for(int i=0;i<29;i++)check(!h.accept(400000+i*1000,zeros,4,4),"short silence");
        for(int i=0;i<1800;i++)check(h.accept(429000+i*1000,zeros,4,4),"virtual digital silence remains observable");
        check(h.attempts==0&&h.longestZero==1829*4,"heartbeat does not create reopen attempts; real recorder orchestration needs device evidence");
        check(!h.accept(2230000,quiet,4,4),"signal recovered on the same handle");
        for(String origin:new String[]{SleepRecordingDfx.APP,SleepRecordingDfx.NOTIFICATION}){
            check(SleepRecordingDfx.outcome(origin,false,false).equals("user_stop"),origin);
            JSONObject preserved=SleepRecordingDfx.end(origin,"audio_finalize_failed",4_770_000,false);
            check(preserved.getString("stop_origin").equals(origin)&&preserved.getBoolean("user_stop_requested"),"tap retained even when muxing fails");
            check(!SleepRecordingDfx.completed(preserved.getString("reason"),false,33_000),"not a successful recording");
        }
        check(SleepRecordingDfx.outcome("none",true,false).equals("service_destroyed"),"destruction is not a tap");
        check(SleepRecordingDfx.outcome("none",false,true).equals("duration_limit"),"timeout has distinct reason");
        check(!SleepRecordingDfx.completed("service_destroyed",true,33_000),"playable partial file is still interrupted");
        check(SleepRecordingDfx.completed("user_stop",true,33_000),"normal completed");
        check(!SleepRecordingDfx.completed("user_stop",false,33_000),"no successful container finalization");
        check(!SleepRecordingDfx.completed("user_stop",true,1024)&&SleepRecordingDfx.completed("user_stop",true,1025),
            "minimum usable recording size boundary");
        check(SleepRecordingDfx.completed("duration_limit",true,33_000),"limit reached with valid container is normal");
        int[] cleanup={0};
        try{
            SleepRecordingDfx.finishContainer(true,()->{throw new IllegalStateException("fake muxer.stop failure");},()->cleanup[0]++);
            throw new AssertionError("muxer exception cannot become completed");
        }catch(IllegalStateException expected){
            check(expected.getMessage().equals("fake muxer.stop failure"),"keep actual muxer failure");
            check(cleanup[0]==1,"release on failure");
        }
        int[] stopped={0};
        try{
            SleepRecordingDfx.finishContainer(false,()->stopped[0]++,()->cleanup[0]++);
            throw new AssertionError("missing track incorrectly finalized");
        }catch(IllegalStateException expected){
            check(stopped[0]==0&&cleanup[0]==2,"missing track: no invalid stop and release exactly once");
        }
        SleepRecordingDfx.finishContainer(true,()->stopped[0]++,()->cleanup[0]++);
        check(stopped[0]==1&&cleanup[0]==3,"valid track finalizes then releases exactly once");
        JSONObject local=new JSONObject().put("pid",123).put("android_exit_ms",12345)
            .put("battery_exempt",false).put("wake_lock_held",true).put("app_version_code",492);
        JSONObject exit=SleepRecordingDfx.end("none","process_exit",4_770_000,false)
            .put("mic_restarts",2).put("battery_at_fault",101).put("power_save_at_fault",true)
            .put("segment_wall_ms",Long.MAX_VALUE).put("android_exit_code",3).put("raw_log","x".repeat(20000));
        JSONObject safe=SleepRecordingDfx.publicSummary(new JSONObject()
            .put(SleepRecordingDfx.KEY,exit).put(SleepRecordingDfx.LOCAL,local));
        check(!safe.getBoolean("user_stop_requested")&&safe.optInt("android_exit_code")==3&&safe.getLong("pcm_ms")==4_770_000,"safe exit evidence retained");
        check(safe.optInt("mic_restarts")==2&&safe.optBoolean("power_save_at_fault")
            &&!safe.has("battery_at_fault")&&safe.optLong("segment_wall_ms")==48L*3600_000,"heartbeat bounds");
        check(!safe.has("pid")&&!safe.has("android_exit_ms")&&!safe.has("raw_log"),"only allowlisted fields");
        check(safe.toString().getBytes(StandardCharsets.UTF_8).length<1024,"sub-KB diagnostic budget");
        check(SleepRecordingDfx.publicSummary(new JSONObject())==null,"legacy data remains unknown");
        check(SleepRecordingDfx.publicSummary(new JSONObject().put(SleepRecordingDfx.KEY,new JSONObject().put("v",2)))==null,
            "unknown diagnostic schema must not be interpreted as v1");
        JSONObject unknown=SleepRecordingDfx.end("fixture-origin","fixture-error",-99,false);
        check(unknown.getString("stop_origin").equals("none")&&unknown.getString("reason").equals("unknown")
            &&unknown.getLong("pcm_ms")==0&&!unknown.getBoolean("user_stop_requested"),"arbitrary origin/reason never leaks or asserts manual stop");
        System.out.println("SleepRecordingDfxTest passed (stop origin, muxer error, bounded export)");
    }
}
