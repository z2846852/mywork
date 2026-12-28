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
        must(!SleepRecoveryPolicy.missed(true,false,1000,999999),"live service irrespective of audio");
        must(!SleepRecoveryPolicy.missed(false,false,1000,330999),"partial gap");
        must(SleepRecoveryPolicy.missed(false,false,1000,331000),"missed heartbeat");
        must(!SleepRecoveryPolicy.missed(false,true,1000,999999),"do not duplicate");
        must(!SleepRecoveryPolicy.missed(false,false,400000,1000),"clock moved backwards");
        for(int code:new int[]{-1,0,2,3,9,13,14})
            must(SleepRecoveryPolicy.automaticExitAllowed(code),"recoverable "+code);
        for(int code:new int[]{1,4,5,6,7,8,10,11,12,15,16})
            must(!SleepRecoveryPolicy.automaticExitAllowed(code),"unsafe exit "+code);
        // Simulate switching to another app whose playback changes the audio route.
        must(SleepRecoveryPolicy.waitForMutedInput(true,1600,false),"valid silenced frames are not recorded");
        must(!SleepRecoveryPolicy.waitForMutedInput(true,-6,true),"dead audio object must not be hidden by cached silence");
        must(!SleepRecoveryPolicy.waitForMutedInput(true,0,true),"muted but no frames for timeout must be checked");
        must(!SleepRecoveryPolicy.waitForMutedInput(false,1600,false),"normal input reaches writer");
        must(SleepRecoveryPolicy.captureState(false,false,false,1000,1000).equals("starting"),"no phantom samples");
        must(SleepRecoveryPolicy.captureState(false,false,true,1000,2000).equals("recording"),"real progress");
        must(SleepRecoveryPolicy.captureState(true,false,true,1000,12000).equals("suppressed"),"known OS mute");
        must(SleepRecoveryPolicy.captureState(true,true,true,1000,12000).equals("recovering"),"dead input takes precedence");
        must(SleepRecoveryPolicy.captureState(false,false,true,1000,11000).equals("recovering"),"independent no-progress watchdog");
        must(SleepRecoveryPolicy.captureState(false,false,true,12000,12000).equals("recording"),"return to normal after write");
        must(SleepRecoveryPolicy.reconnectDelayMs(1)==1000&&SleepRecoveryPolicy.reconnectDelayMs(2)==3000&&SleepRecoveryPolicy.reconnectDelayMs(3)==7000,"bounded route-change backoff");
        must(SleepRecoveryPolicy.reportInterrupted(true,false,false),"recording failure must outlive foreground notification");
        must(!SleepRecoveryPolicy.reportInterrupted(false,false,false),"monitor-only failure is not recording loss");
        must(!SleepRecoveryPolicy.reportInterrupted(true,true,false),"normal end is not interruption");
        must(!SleepRecoveryPolicy.reportInterrupted(true,false,true),"manual cancellation before writer opens is not interruption");
        System.out.println("SleepRecoveryPolicyTest: recovery, progress and interruption assertions passed");
    }
}
