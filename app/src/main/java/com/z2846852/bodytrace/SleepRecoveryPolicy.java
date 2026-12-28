package com.z2846852.bodytrace;

final class SleepRecoveryPolicy {
    private SleepRecoveryPolicy(){}
    static boolean mayRestart(boolean enabled,int boot,int priorBoot,long now,long deadline,int attempts){
        return enabled&&boot>=0&&boot==priorBoot&&now>=0&&now<deadline&&attempts>=0&&attempts<2;
    }
    static boolean missed(boolean serviceActive,boolean alreadyReported,long last,long now){
        return !serviceActive&&!alreadyReported&&last>0&&now>=last&&now-last>=330_000L;
    }
    // System silence is not a valid audio frame. It must also never hide a
    // dead AudioRecord or a timed-out read.
    static boolean waitForMutedInput(boolean suppressed,int count,boolean stalled){
        return suppressed&&count>=0&&!stalled;
    }
    static String captureState(boolean suppressed,boolean fault,boolean hasFrames,long last,long now){
        if(fault)return "recovering";
        if(suppressed)return "suppressed";
        if(now-last>=10_000L)return "recovering";
        return hasFrames?"recording":"starting";
    }
    static long reconnectDelayMs(int failures){
        return failures<=1?1000L:failures==2?3000L:7000L;
    }
    static boolean reportInterrupted(boolean saveRequested,boolean saved,boolean cancelledBeforeOpen){
        return saveRequested&&!saved&&!cancelledBeforeOpen;
    }
    static boolean automaticExitAllowed(int code){
        // Public Android ApplicationExitInfo codes: deny crash/ANR, initialization,
        // permission/user changes and package updates; unknown OEM causes may be absent.
        return code==-1||code==0||code==2||code==3||code==9||code==13||code==14;
    }
}
