package com.z2846852.bodytrace;

public final class SleepRecoveryPolicyTest {
    private static void must(boolean condition,String name){
        if(!condition)throw new AssertionError(name);
    }
    public static void main(String[] args){
        must(SleepRecoveryPolicy.mayRestart(true,4,4,100,200,0),"armed in same boot");
        must(!SleepRecoveryPolicy.mayRestart(false,4,4,100,200,0),"disabled");
        must(!SleepRecoveryPolicy.mayRestart(true,5,4,100,200,0),"reboot");
        must(!SleepRecoveryPolicy.mayRestart(true,-1,-1,100,200,0),"boot evidence unavailable");
        must(!SleepRecoveryPolicy.mayRestart(true,4,4,200,200,0),"expired");
        must(SleepRecoveryPolicy.mayRestart(true,4,4,100,200,1),"second allowed");
        must(!SleepRecoveryPolicy.mayRestart(true,4,4,100,200,2),"bounded attempts");
        must(!SleepRecoveryPolicy.mayRestart(true,4,4,-1,200,0),"invalid clock evidence");
        must(!SleepRecoveryPolicy.mayRestart(true,4,4,100,200,-1),"invalid recovery count");
        must(!SleepRecoveryPolicy.missed(true,false,1000,999999),"live service irrespective of audio");
        must(!SleepRecoveryPolicy.missed(false,false,1000,330999),"partial gap");
        must(SleepRecoveryPolicy.missed(false,false,1000,331000),"missed heartbeat");
        must(!SleepRecoveryPolicy.missed(false,true,1000,999999),"do not duplicate");
        must(!SleepRecoveryPolicy.missed(false,false,400000,1000),"clock moved backwards");
        for(int code:new int[]{-1,0,2,3,9,13,14})
            must(SleepRecoveryPolicy.automaticExitAllowed(code),"recoverable "+code);
        for(int code:new int[]{1,4,5,6,7,8,10,11,12,15,16})
            must(!SleepRecoveryPolicy.automaticExitAllowed(code),"unsafe exit "+code);
        // Exercise 36,002 decision calls, not an Android recorder or a timed
        // soak. The simulated adapter must not choose consume/replace/fail
        // while the OS returns either silenced samples or no usable frames.
        int consumed=0,released=0,failed=0,skipped=0;
        for(int tick=0;tick<36_002;tick++){
            boolean available=tick==0||tick==36_001;
            boolean muted=!available&&tick%2==0;
            int count=available?1600:muted&&tick%4==0?1600:tick%9==0?-3:0;
            SleepRecoveryPolicy.ReadAction action=SleepRecoveryPolicy.readAction(muted,count,true);
            switch(action){
                case CONSUME: consumed+=count;break;
                case REPLACE_DEAD: released++;break;
                case FAIL: failed++;break;
                case WAIT: skipped++;break;
            }
        }
        must(consumed==3200&&released==0&&failed==0&&skipped==36_000,
            "36,000 unavailable read decisions do not request replacement or failure; actual samples consume before and after");
        for(int soft:new int[]{0,-1,-3}){
            must(SleepRecoveryPolicy.readAction(true,soft,false)==SleepRecoveryPolicy.ReadAction.WAIT,
                "OS suppression does not kill capture: "+soft);
            must(SleepRecoveryPolicy.readAction(false,soft,true)==SleepRecoveryPolicy.ReadAction.WAIT,
                "live handle survives transient no-input result: "+soft);
        }
        for(boolean muted:new boolean[]{true,false}){
            must(SleepRecoveryPolicy.readAction(muted,-6,false)==SleepRecoveryPolicy.ReadAction.REPLACE_DEAD,
                "Android explicitly invalidated the object");
            must(SleepRecoveryPolicy.readAction(muted,-2,true)==SleepRecoveryPolicy.ReadAction.FAIL,
                "invalid buffer arguments are not a soft mute");
        }
        must(SleepRecoveryPolicy.readAction(false,-7,true)==SleepRecoveryPolicy.ReadAction.FAIL,
            "unknown error is not silently classified as suppression");
        must(SleepRecoveryPolicy.readAction(false,-3,false)==SleepRecoveryPolicy.ReadAction.FAIL,
            "broken uninitialized/stopped recorder is not live");
        must(SleepRecoveryPolicy.captureState(false,false,false,false,false,1000,1000).equals("starting"),"no phantom samples");
        must(SleepRecoveryPolicy.captureState(false,false,false,false,true,1000,2000).equals("recording"),"real progress");
        must(SleepRecoveryPolicy.captureState(true,false,true,false,true,1000,12000).equals("suppressed"),"known OS mute");
        must(SleepRecoveryPolicy.captureState(false,true,false,false,true,1000,12000).equals("recovering"),"dead input");
        must(SleepRecoveryPolicy.captureState(false,false,false,false,true,1000,11000).equals("waiting"),"stalled read/encoder: status only");
        must(SleepRecoveryPolicy.captureState(false,false,true,false,true,1000,2000).equals("waiting"),"live transient error");
        must(SleepRecoveryPolicy.captureState(false,false,false,true,true,12000,12000).equals("silent"),"all-zero stream is still delivering frames");
        must(SleepRecoveryPolicy.captureState(false,false,false,false,true,12000,12000).equals("recording"),"fresh write recovers");
        must(SleepRecoveryPolicy.reportInterrupted(true,false,false),"recording failure must outlive foreground notification");
        must(!SleepRecoveryPolicy.reportInterrupted(false,false,false),"monitor-only failure is not recording loss");
        must(!SleepRecoveryPolicy.reportInterrupted(true,true,false),"normal end is not interruption");
        must(!SleepRecoveryPolicy.reportInterrupted(true,false,true),"manual cancellation before writer opens is not interruption");
        System.out.println("SleepRecoveryPolicyTest: recovery, progress and interruption assertions passed");
    }
}
