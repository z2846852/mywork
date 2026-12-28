package com.z2846852.bodytrace;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.SystemClock;
import android.provider.Settings;
import org.json.JSONArray;
import org.json.JSONObject;

/** Private, bounded diagnostics and authorization for one already-started recording. */
final class SleepAutoRecovery {
    static final int INTERVAL_MINUTES=5;
    static final long INTERVAL_MS=INTERVAL_MINUTES*60_000L;
    private static final String PREF="sleep_recovery_control_v1";
    private SleepAutoRecovery(){}
    private static SharedPreferences prefs(Context c){return c.getSharedPreferences(PREF,Context.MODE_PRIVATE);}
    private static int boot(Context c){
        try{return Settings.Global.getInt(c.getContentResolver(),Settings.Global.BOOT_COUNT,-1);}
        catch(RuntimeException denied){return -1;}
    }
    static synchronized boolean enabled(Context c){return prefs(c).getBoolean("enabled",false);}
    static synchronized boolean setEnabled(Context c,boolean value){
        return prefs(c).edit().putBoolean("enabled",value).commit();
    }
    static synchronized void arm(Context c,String id,long duration,boolean feedback){
        long remaining=Math.max(0,RecordingBreaks.MAX_MS-duration);
        prefs(c).edit().putString("id",id).putInt("boot",boot(c))
            .putLong("deadline",SystemClock.elapsedRealtime()+remaining)
            .putInt("attempts",0).putLong("pulse",System.currentTimeMillis())
            .putBoolean("feedback",feedback).putBoolean("reported",false).commit();
    }
    static synchronized void feedback(Context c,String id,boolean value){
        SharedPreferences p=prefs(c);
        if(!id.isEmpty()&&id.equals(p.getString("id","")))p.edit().putBoolean("feedback",value).commit();
    }
    static synchronized void pulse(Context c,String id){
        SharedPreferences p=prefs(c);
        if(id.equals(p.getString("id","")))p.edit().putLong("pulse",System.currentTimeMillis())
            .putBoolean("reported",false).apply();
    }
    static synchronized void clear(Context c,String id){
        SharedPreferences p=prefs(c);
        if(id.isEmpty()||id.equals(p.getString("id","")))p.edit().remove("id").remove("pulse").commit();
    }
    static synchronized boolean hasPending(Context c){return !prefs(c).getString("id","").isEmpty();}
    static final class Lease{
        final String id;
        final boolean feedback;
        final long deadline;
        Lease(String id,boolean feedback,long deadline){this.id=id;this.feedback=feedback;this.deadline=deadline;}
    }
    static synchronized Lease take(Context c){
        SharedPreferences p=prefs(c);
        String id=p.getString("id","");
        if(id.isEmpty())return null;
        int n=p.getInt("attempts",0);
        long now=SystemClock.elapsedRealtime(),deadline=p.getLong("deadline",0);
        if(!SleepRecoveryPolicy.mayRestart(enabled(c),boot(c),p.getInt("boot",-1),now,deadline,n)){
            log(c,"blocked","未自动续录：开关关闭、授权已过期或已达到重试上限。");
            clear(c,id);
            return null;
        }
        if(!p.edit().putInt("attempts",n+1).putBoolean("reported",true).commit())return null;
        log(c,"interrupted","系统重新启动了录音服务，正在尝试从上次断点续录。");
        return new Lease(id,p.getBoolean("feedback",false),deadline);
    }
    static synchronized JSONObject status(Context c,boolean serviceActive){
        SharedPreferences p=prefs(c);
        long now=System.currentTimeMillis(),last=p.getLong("pulse",0);
        if(SleepRecoveryPolicy.missed(serviceActive,p.getBoolean("reported",false),last,now)){
            p.edit().putBoolean("reported",true).commit();
            log(c,"interrupted","发现服务不在运行，且至少漏记了一次心跳；确切中断时间未知。");
        }
        try{return new JSONObject().put("enabled",enabled(c))
            .put("interval_minutes",INTERVAL_MINUTES).put("entries",entries(p));}
        catch(Exception impossible){return new JSONObject();}
    }
    private static JSONArray entries(SharedPreferences p){
        try{return new JSONArray(p.getString("entries","[]"));}
        catch(Exception invalid){return new JSONArray();}
    }
    static synchronized void log(Context c,String kind,String detail){
        SharedPreferences p=prefs(c);
        JSONArray previous=entries(p),next=new JSONArray();
        for(int i=Math.max(0,previous.length()-255);i<previous.length();i++)next.put(previous.opt(i));
        try{
            next.put(new JSONObject().put("time_ms",System.currentTimeMillis())
                .put("kind",kind).put("detail",detail));
            p.edit().putString("entries",next.toString()).commit();
        }catch(Exception e){android.util.Log.w("SleepRecorder","Unable to save heartbeat event",e);}
    }
}
