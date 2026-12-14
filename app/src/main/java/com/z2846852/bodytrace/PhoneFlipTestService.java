package com.z2846852.bodytrace;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import org.json.JSONObject;

/** Bounded user-initiated test, independent of microphone, recording and sleep journal. */
public final class PhoneFlipTestService extends Service {
    private static final String CHANNEL="bodytrace_phone_flip";
    private static final int NOTIFICATION=4224;
    private static final long TIMEOUT_MS=120_000L;
    private static volatile String last="{\"type\":\"sleep_flip_status\",\"state\":\"idle\",\"reported\":false}";
    private final Handler handler=new Handler(Looper.getMainLooper());
    private final Runnable timeout=()->finish("expired","两分钟内未检测到翻转，可重试",0,false,null);
    private PowerManager.WakeLock wakeLock;
    private PhoneFlipSensor monitor;
    private boolean finishing;

    @Override public IBinder onBind(Intent intent){return null;}

    static JSONObject status(){
        try{return new JSONObject(last);}
        catch(Exception ignored){return new JSONObject();}
    }

    @Override public int onStartCommand(Intent intent,int flags,int startId){
        if(monitor!=null){publish(status());return START_NOT_STICKY;}
        if(finishing){stopSelf();return START_NOT_STICKY;}
        try{
            NotificationManager nm=getSystemService(NotificationManager.class);
            nm.createNotificationChannel(new NotificationChannel(CHANNEL,"手机翻转测试",NotificationManager.IMPORTANCE_LOW));
            PendingIntent open=PendingIntent.getActivity(this,NOTIFICATION,new Intent(this,MainActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),PendingIntent.FLAG_IMMUTABLE|PendingIntent.FLAG_UPDATE_CURRENT);
            Notification notification=new Notification.Builder(this,CHANNEL).setSmallIcon(android.R.drawable.ic_menu_rotate)
                .setContentTitle(getString(R.string.app_name)+" · 手机翻转测试").setContentText("只测翻转，不使用麦克风 · 最长两分钟")
                .setContentIntent(open).setOngoing(true).build();
            if(Build.VERSION.SDK_INT>=34)startForeground(NOTIFICATION,notification,ServiceInfo.FOREGROUND_SERVICE_TYPE_SHORT_SERVICE);
            else if(Build.VERSION.SDK_INT>=29)startForeground(NOTIFICATION,notification,0);
            else startForeground(NOTIFICATION,notification);
            PowerManager power=getSystemService(PowerManager.class);
            if(power==null)throw new IllegalStateException("无法读取电源状态");
            wakeLock=power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK,"bodytrace:phone-flip-test");
            wakeLock.setReferenceCounted(false);
            wakeLock.acquire(TIMEOUT_MS+2_000L);
            monitor=new PhoneFlipSensor(this,handler,new PhoneFlipSensor.Observer(){
                @Override public void baseline(PhoneFlipGate.Face face){
                    if(face==PhoneFlipGate.Face.UNKNOWN)emit("waiting","先将手机平放并放稳，再翻到另一面",0,false,null);
                    else emit("armed","已识别"+(face==PhoneFlipGate.Face.FACE_UP?"屏幕朝上":"屏幕朝下")+"，现在翻到另一面并放稳",0,false,null);
                }
                @Override public void flipped(PhoneFlipGate.Face destination,long wall,long elapsed,boolean screenOff){
                    finish("detected","已检测到手机翻转（未写入睡眠记录）",wall,screenOff,PhoneFlipSensor.direction(destination));
                }
            });
            if(!monitor.start())finish("error","这台手机没有可用的翻转传感器",0,false,null);
            else{
                emit("waiting","先将手机平放并放稳，再翻到另一面",0,false,null);
                handler.postDelayed(timeout,TIMEOUT_MS);
            }
        }catch(RuntimeException error){
            android.util.Log.w("PhoneFlipTest","Unable to start flip test",error);
            finish("error","无法开启翻转测试，请返回应用后重试",0,false,null);
        }
        return START_NOT_STICKY;
    }

    private void publish(JSONObject data){
        sendBroadcast(new Intent(SleepAnalysisService.ACTION_EVENT).setPackage(getPackageName())
            .putExtra(SleepAnalysisService.EXTRA_JSON,data.toString()));
    }

    private void emit(String state,String message,long wall,boolean screenOff,String direction){
        try{
            JSONObject result=new JSONObject().put("type","sleep_flip_status").put("state",state)
                .put("message",message).put("reported",false);
            if(wall>0)result.put("time_ms",wall).put("screen_off",screenOff).put("direction",direction);
            last=result.toString();
            publish(result);
        }catch(Exception ignored){}
    }

    private void release(){
        handler.removeCallbacks(timeout);
        if(monitor!=null){monitor.stop();monitor=null;}
        if(wakeLock!=null){
            if(wakeLock.isHeld())wakeLock.release();
            wakeLock=null;
        }
    }

    private void finish(String state,String message,long wall,boolean screenOff,String direction){
        if(finishing)return;
        finishing=true;
        release();
        emit(state,message,wall,screenOff,direction);
        stopForeground(STOP_FOREGROUND_REMOVE);
        stopSelf();
    }

    @Override public void onTimeout(int startId){timeout.run();}
    @Override public void onTimeout(int startId,int type){timeout.run();}
    @Override public void onDestroy(){
        release();
        if(!finishing)emit("cancelled","已取消翻转测试",0,false,null);
        super.onDestroy();
    }
}
