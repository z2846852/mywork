package com.z2846852.bodytrace;

final class SleepRecoveryPolicy {
    private SleepRecoveryPolicy(){}
    static boolean mayRestart(boolean enabled,int boot,int priorBoot,long now,long deadline,int attempts){
        return enabled&&boot>=0&&boot==priorBoot&&now>=0&&now<deadline&&attempts>=0&&attempts<2;
    }
    static boolean missed(boolean serviceActive,boolean alreadyReported,long last,long now){
        return !serviceActive&&!alreadyReported&&last>0&&now>=last&&now-last>=330_000L;
    }
    // Stable return codes from Android AudioRecord.read(): DEAD_OBJECT -6,
    // BAD_VALUE -2, INVALID_OPERATION -3, ERROR -1. A non-blocking 0
    // only means that no frames are available now.
    enum ReadAction { CONSUME, WAIT, REPLACE_DEAD, FAIL }
    static ReadAction readAction(boolean silenced,int count,boolean liveHandle){
        if(count==-6)return ReadAction.REPLACE_DEAD;
        if(count==-2)return ReadAction.FAIL;
        if(count==0)return ReadAction.WAIT;
        if(count>0)return silenced?ReadAction.WAIT:ReadAction.CONSUME;
        if((count==-1||count==-3)&&(silenced||liveHandle))return ReadAction.WAIT;
        return ReadAction.FAIL;
    }
    static String captureState(boolean suppressed,boolean dead,boolean waiting,boolean silent,
                               boolean hasFrames,long last,long now){
        if(dead)return "recovering";
        if(suppressed)return "suppressed";
        if(waiting||now-last>=10_000L)return "waiting";
        if(silent)return "silent";
        return hasFrames?"recording":"starting";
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
