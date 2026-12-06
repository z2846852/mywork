package com.z2846852.bodytrace;

import android.app.usage.UsageEvents;
import android.app.usage.UsageStatsManager;
import android.content.Context;
import android.content.SharedPreferences;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Map;
import java.util.UUID;
import org.json.JSONArray;
import org.json.JSONObject;

/** Compact, sealed daily summaries. Source events and per-event times never leave the phone. */
final class PhoneUsageDaily {
    private static final ZoneId TZ=ZoneId.of("Asia/Shanghai");
    private static final int LOOKBACK=7, MAX_EVENTS=160000;
    private static final long PADDING_MS=6*3600000L, EVENT_GRACE_MS=10*60000L;
    private static final class DeferredBoundary extends Exception {}
    private final Context context;
    private final SharedPreferences prefs;

    PhoneUsageDaily(Context context){
        this.context=context.getApplicationContext();
        prefs=context.getSharedPreferences("phone_usage_daily",Context.MODE_PRIVATE);
    }
    boolean ready(){return new PhoneSleepHistory(context).hasUsageAccess();}
    int cutoff(){return prefs.getInt("cutoff",5);}
    void setCutoff(int hour){
        if(hour<0||hour>8)throw new IllegalArgumentException("请选择 00:00–08:00");
        prefs.edit().putInt("cutoff",hour).apply();
    }
    String lastDate(){return prefs.getString("last_date_"+cutoff(),"");}
    boolean enabled(){return prefs.getBoolean("enabled",true);}
    void setEnabled(boolean enabled){prefs.edit().putBoolean("enabled",enabled).apply();}

    private JSONObject scan(LocalDate day,String device,int cutoff)throws Exception {
        UsageStatsManager manager=(UsageStatsManager)context.getSystemService(Context.USAGE_STATS_SERVICE);
        if(manager==null)return null;
        long start=day.atTime(cutoff,0).atZone(TZ).toInstant().toEpochMilli();
        long end=day.plusDays(1).atTime(cutoff,0).atZone(TZ).toInstant().toEpochMilli();
        long lateStart=day.plusDays(1).atStartOfDay(TZ).toInstant().toEpochMilli();
        PhoneUsageTotals total=new PhoneUsageTotals(start,end,lateStart);
        // Boundary context lets the same observed interval split cleanly at midnight.
        long now=System.currentTimeMillis();
        if(now<end+EVENT_GRACE_MS)throw new DeferredBoundary();
        UsageEvents records=manager.queryEvents(start-PADDING_MS,Math.min(now,end+PADDING_MS+1));
        if(records==null)return null;
        UsageEvents.Event event=new UsageEvents.Event();
        int read=0;
        while(records.hasNextEvent()&&++read<=MAX_EVENTS){
            if(!records.getNextEvent(event))break;
            int t=event.getEventType();
            if(t==1||t==2||t==15||t==16||t==17||t==18||t==26||t==27)
                total.accept(event.getTimeStamp(),t,event.getPackageName());
        }
        if(read<=MAX_EVENTS&&total.awaitsBoundary(now,PADDING_MS))throw new DeferredBoundary();
        if(total.first<0&&total.screen==0)return null;
        ArrayList<Map.Entry<String,Long>> sorted=new ArrayList<>(total.apps.entrySet());
        sorted.sort((a,b)->{int n=Long.compare(b.getValue(),a.getValue());return n!=0?n:a.getKey().compareTo(b.getKey());});
        JSONArray apps=new JSONArray();
        for(Map.Entry<String,Long> row:sorted){
            long seconds=row.getValue()/1000;
            if(seconds==0)continue;
            apps.put(new JSONArray().put(row.getKey()).put(seconds)
                .put(total.lateApps.getOrDefault(row.getKey(),0L)/1000));
        }
        return new JSONObject().put("schema_version",1).put("date",day.toString()).put("timezone",TZ.getId())
            .put("day_cutoff_hour",cutoff).put("device",device).put("coverage","observed_events_only").put("truncated",read>MAX_EVENTS)
            .put("boundary_unresolved",total.hasUnclosedBoundary())
            .put("screen_seconds",total.screen/1000).put("screen_after_midnight_seconds",total.lateScreen/1000)
            .put("app_columns",new JSONArray().put("package").put("foreground_seconds").put("foreground_after_midnight_seconds"))
            .put("apps",apps);
    }

    void sync(GitHubApi api,String token)throws Exception {
        sync(api,token,()->true);
    }

    void sync(GitHubApi api,String token,java.util.function.BooleanSupplier running)throws Exception {
        synchronized(PhoneUsageDaily.class){syncLocked(api,token,running);}
    }

    private void syncLocked(GitHubApi api,String token,java.util.function.BooleanSupplier running)throws Exception{
        if(!running.getAsBoolean()||!enabled()||!ready())return;
        String device=prefs.getString("device","");
        if(device.isEmpty()){
            device=UUID.randomUUID().toString().replace("-","");
            if(!prefs.edit().putString("device",device).commit())throw new IllegalStateException("手机报告标识保存失败");
        }
        int cutoff=cutoff();
        LocalDate today=java.time.ZonedDateTime.now(TZ).minusHours(cutoff).toLocalDate();
        boolean deferred=false;
        String scanKey="scan_date_"+cutoff;
        String lastChecked=prefs.getString(scanKey,"");
        if(!today.toString().equals(lastChecked)){
            SharedPreferences.Editor pending=prefs.edit();
            for(int i=LOOKBACK;i>=1;i--){
                if(!running.getAsBoolean())return;
                LocalDate day=today.minusDays(i);
                String d=cutoff+"_"+day;
                if(prefs.getBoolean("sent_"+d,false)||prefs.contains("pending_"+d))continue;
                try{
                    JSONObject report=scan(day,device,cutoff);
                    if(report!=null)pending.putString("pending_"+d,report.toString());
                }catch(DeferredBoundary e){deferred=true;}
            }
            if(!deferred)pending.putString(scanKey,today.toString());
            if(!pending.commit())throw new IllegalStateException("手机报告保存失败");
        }
        ArrayList<String> keys=new ArrayList<>();
        for(String key:prefs.getAll().keySet())if(key.startsWith("pending_"))keys.add(key);
        Collections.sort(keys);
        for(String key:keys){
            if(!running.getAsBoolean()||!enabled()||!ready())return;
            String id=key.substring(8);
            JSONObject report=new JSONObject(prefs.getString(key,""));
            int reportCutoff=report.getInt("day_cutoff_hour");
            if(reportCutoff!=cutoff())continue;
            String date=report.getString("date");
            api.uploadPhoneUsage(token,report);
            String lastKey="last_date_"+reportCutoff, last=prefs.getString(lastKey,"");
            if(!prefs.edit().remove(key).putBoolean("sent_"+id,true)
                .putString(lastKey,last.compareTo(date)<0?date:last).commit())
                throw new IllegalStateException("手机报告回执保存失败，可安全重试");
        }
        SharedPreferences.Editor clean=prefs.edit();
        String retention=today.minusDays(30).toString();
        for(String key:prefs.getAll().keySet())
            if(key.startsWith("sent_")&&key.substring(7).compareTo(retention)<0)clean.remove(key);
        clean.apply();
    }
}
