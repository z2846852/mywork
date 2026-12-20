package com.z2846852.bodytrace;

final class SleepRecoveryPolicy {
    private SleepRecoveryPolicy(){}
    static boolean mayRestart(boolean enabled,int boot,int priorBoot,long now,long deadline,int attempts){
        return enabled&&boot>=0&&boot==priorBoot&&now>=0&&now<deadline&&attempts>=0&&attempts<2;
    }
    static boolean missed(boolean serviceActive,boolean alreadyReported,long last,long now){
        return !serviceActive&&!alreadyReported&&last>0&&now>=last&&now-last>=330_000L;
    }
    static boolean automaticExitAllowed(int code){
        // Public Android ApplicationExitInfo codes: deny crash/ANR, initialization,
        // permission/user changes and package updates; unknown OEM causes may be absent.
        return code==-1||code==0||code==2||code==3||code==9||code==13||code==14;
    }
}
