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
        System.out.println("SleepRecoveryPolicyTest: 30 assertions passed");
    }
}
